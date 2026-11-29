// Fetches the account's gas bills, downloads the PDFs that are missing, reads the
// consumption data out of them and reconciles payments marked by hand.
const fs = require('node:fs');
const junin = require('./junin');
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

// One row of the account statement, as the Oficina Virtual returns it
function normalize(row) {
  return {
    nro: String(row.numero_comprobante),
    cis: row.cis ? String(row.cis) : null,
    numeroFactura: row.numero_factura || null,
    emision: isoDate(row.fecha_emision),
    vencimiento: isoDate(row.fecha_vencimiento),
    fechaPago: isoDate(row.fecha_pago),
    importe: arNum(row.importe_final),
    saldo: arNum(row.saldo) ?? 0,
    estadoSitio: row.factura_estado_label || (String(row.estado) === '1' ? 'Abonado' : 'Pendiente'),
  };
}

// Municipal fee rows (tipoFactura "T") share the statement but are not gas bills
function isGasBill(row) {
  return row.tipoFactura !== 'T' && /^\d{4}-\d{8}$/.test(String(row.numero_comprobante || ''));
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

async function syncOnce({ store, usuario, clave, desde, client = junin, extract = pdfText, now = () => new Date(), log = console }) {
  const inicio = now().toISOString();
  const resumen = { inicio, fin: null, ok: false, error: null, nuevas: [], pagosConfirmados: [], pdfsDescargados: [], avisos: [] };
  try {
    if (!usuario || !clave) {
      throw Object.assign(new Error('Faltan las credenciales: configurá USR y PWD en la app'), { auth: true });
    }
    const auth = await client.login(usuario, clave);
    const cisList = await client.gasServices(auth);
    if (!cisList.length) throw new Error('La cuenta no tiene servicios de gas asociados');

    const filas = [];
    for (const cis of cisList) filas.push(...(await client.invoices(auth, cis)));

    const hoy = now().toISOString();
    for (const row of filas.filter(isGasBill)) {
      const g = normalize(row);
      if (!g.emision || g.emision < desde) continue;
      const prev = store.data.facturas[g.nro];
      if (!prev) {
        store.data.facturas[g.nro] = { ...g, detectada: hoy, consumo: null, pagoProvisorio: null };
        resumen.nuevas.push(g.nro);
      } else {
        // A payment marked by hand is confirmed when the site shows the bill as paid
        if (prev.pagoProvisorio && !pagada(prev) && pagada(g)) {
          prev.pagoProvisorio.confirmado = hoy;
          resumen.pagosConfirmados.push(g.nro);
        }
        Object.assign(prev, g);
      }
      store.data.facturas[g.nro].downKey = row.downKey || null;
    }

    // PDFs: the newest first; a bill whose PDF is not ready yet is retried next time
    const sinPdf = Object.values(store.data.facturas)
      .filter((f) => !store.hasPdf(f.nro) && f.downKey)
      .sort((a, b) => (b.emision || '').localeCompare(a.emision || ''));
    if (sinPdf.length) {
      const serviceToken = await client.pdfServiceToken();
      for (const f of sinPdf) {
        try {
          store.writePdf(f.nro, await client.invoicePdf(f.downKey, serviceToken));
          resumen.pdfsDescargados.push(f.nro);
          delete f.pdfError;
        } catch (err) {
          f.pdfError = err.message;
          resumen.avisos.push(`${f.nro}: ${err.message}`);
        }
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
      delete f.downKey; // only valid for the current statement; not worth keeping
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

module.exports = { syncOnce, reparseIfNeeded, normalize, isGasBill, PARSER_VERSION };
