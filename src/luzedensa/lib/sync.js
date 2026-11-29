// Fetches the account's electricity bills, downloads the PDFs that are missing, reads the
// consumption data out of them and reconciles payments marked by hand.
const fs = require('node:fs');
const edensa = require('./edensa');
const { pdfText } = require('./pdftext');
const { parseBill, missingFields, arNum } = require('./parse');

// Bump when parse.js changes: every stored PDF is read again on start
const PARSER_VERSION = 1;

function isoDate(s) {
  if (!s) return null;
  const t = String(s).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(t)) return t.slice(0, 10);
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

// "202612" -> "2026-12"
function periodo(p) {
  const m = /^(\d{4})(\d{2})$/.exec(String(p || ''));
  return m ? `${m[1]}-${m[2]}` : null;
}

const ESTADOS = { IMPAGA: 'Pendiente', COBRADA: 'Abonado', PAGADA: 'Abonado' };

// One bill of the list, as the Oficina Virtual returns it
function normalize(row, cis) {
  const sitio = String(row.status || '').trim().toUpperCase();
  return {
    nro: String(row.external_id),
    cis: cis ? String(cis) : null,
    numeroFactura: row.document_number || null,
    tipo: String(row.document_type || '').trim() || null,
    periodo: periodo(row.period),
    periodoDesde: isoDate(row.period_started_on),
    periodoHasta: isoDate(row.period_ended_on),
    emision: isoDate(row.issued_on),
    vencimiento: isoDate(row.first_expiration_on),
    segundoVencimiento: isoDate(row.second_expiration_on),
    importe: arNum(row.amount),
    importeConRecargo: arNum(row.surcharge_amount),
    saldo: arNum(row.balance) ?? 0,
    estadoSitio: ESTADOS[sitio] || (sitio ? sitio[0] + sitio.slice(1).toLowerCase() : null),
    kwhGrilla: arNum(row.consumption),
    descargable: row.downloadable !== false,
  };
}

function isBill(row) {
  return /^\d{4}-\d{8}$/.test(String(row.external_id || ''));
}

function pagada(f) {
  return (f.saldo ?? 0) <= 0;
}

async function readPdf(store, nro, extract = pdfText) {
  const text = await extract(fs.readFileSync(store.pdfPath(nro)));
  const consumo = parseBill(text);
  return { consumo, faltan: missingFields(consumo) };
}

// Reads again every stored PDF when the parser changed since they were read
async function reparseIfNeeded(store, log = console) {
  if (store.data.parserVersion === PARSER_VERSION) return;
  for (const f of Object.values(store.data.facturas)) {
    if (!store.hasPdf(f.nro)) continue;
    try {
      const { consumo, faltan } = await readPdf(store, f.nro);
      f.consumo = consumo;
      f.camposFaltantes = faltan;
    } catch (err) {
      log.error(`No pude leer el PDF ${f.nro}: ${err.message}`);
    }
  }
  store.data.parserVersion = PARSER_VERSION;
  store.save();
}

async function syncOnce({ store, usuario, clave, desde, client = edensa, extract = pdfText, now = () => new Date(), log = console }) {
  const inicio = now().toISOString();
  const resumen = { inicio, fin: null, ok: false, error: null, nuevas: [], pagosConfirmados: [], pdfsDescargados: [], avisos: [] };
  try {
    if (!usuario || !clave) {
      throw Object.assign(new Error('Faltan las credenciales: configurá USR y PWD en la app'), { auth: true });
    }
    const token = await client.login(usuario, clave);
    const cuentas = await client.accounts(token);
    if (!cuentas.length) throw new Error('La cuenta no tiene suministros asociados');

    store.data.suministros = store.data.suministros || {};
    const hoy = now().toISOString();
    for (const cta of cuentas) {
      const cis = String(cta.client_number);
      store.data.suministros[cis] = {
        direccion: String(cta.address || '').replace(/\s+/g, ' ').trim() || null,
        localidad: cta.city || null,
        tarifa: String(cta.rate || '').replace(/\s+/g, ' ').trim() || null,
        estado: cta.status_label || null,
      };
      for (const row of (await client.bills(token, cta.id)).filter(isBill)) {
        const g = normalize(row, cis);
        if (!g.emision || g.emision < desde) continue;
        const prev = store.data.facturas[g.nro];
        if (!prev) {
          store.data.facturas[g.nro] = { ...g, detectada: hoy, consumo: null, pagoProvisorio: null };
          resumen.nuevas.push(g.nro);
        } else {
          if (!pagada(prev) && pagada(g)) {
            // The site does not tell the payment date: keep the day it was first seen paid
            g.fechaPagoDetectada = hoy.slice(0, 10);
            // A payment marked by hand is confirmed when the site shows the bill as paid
            if (prev.pagoProvisorio) {
              prev.pagoProvisorio.confirmado = hoy;
              resumen.pagosConfirmados.push(g.nro);
            }
          }
          Object.assign(prev, g);
        }
      }
    }

    // PDFs: the newest first; a bill whose PDF is not ready yet is retried next time
    const sinPdf = Object.values(store.data.facturas)
      .filter((f) => !store.hasPdf(f.nro) && f.cis && f.descargable !== false)
      .sort((a, b) => (b.emision || '').localeCompare(a.emision || ''));
    for (const f of sinPdf) {
      try {
        store.writePdf(f.nro, await client.billPdf(token, f.cis, f.nro));
        resumen.pdfsDescargados.push(f.nro);
        delete f.pdfError;
      } catch (err) {
        f.pdfError = err.message;
        resumen.avisos.push(`${f.nro}: ${err.message}`);
      }
    }
    for (const f of Object.values(store.data.facturas)) {
      if (store.hasPdf(f.nro) && (!f.consumo || resumen.pdfsDescargados.includes(f.nro))) {
        try {
          const { consumo, faltan } = await readPdf(store, f.nro, extract);
          f.consumo = consumo;
          f.camposFaltantes = faltan;
          if (faltan.length) resumen.avisos.push(`${f.nro}: no encontré ${faltan.join(', ')} en el PDF`);
        } catch (err) {
          resumen.avisos.push(`${f.nro}: no pude leer el PDF (${err.message})`);
        }
      }
    }
    store.data.parserVersion = PARSER_VERSION;
    resumen.ok = true;
  } catch (err) {
    resumen.error = err.message;
    resumen.errorCredenciales = Boolean(err.auth);
    log.error(`Sincronización fallida: ${err.message}`);
  }
  resumen.fin = now().toISOString();
  const sync = store.data.sync;
  sync.ultima = resumen;
  if (resumen.ok) sync.ultimaExitosa = resumen.fin;
  sync.historial = [resumen, ...(sync.historial || [])].slice(0, 30);
  store.save();
  return resumen;
}

module.exports = { syncOnce, reparseIfNeeded, normalize, isBill, PARSER_VERSION };
