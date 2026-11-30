// Creating, editing and importing receipts (recibos) and invoices (facturas).
const { proponer, validar, aplicar } = require('./conciliar');

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

// "(100.000)", "116.000", "$ 1.234,56", "1234.5", 1234.5 -> cents (always positive)
function parseImporte(v) {
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(Math.abs(v) * 100) : null;
  let s = String(v ?? '').replace(/[$\s() ]/g, '').replace(/^-/, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}

// "19/12/25", "9/3/2026", "2026-03-09" -> "2026-03-09"
function parseFecha(v) {
  const s = String(v ?? '').trim();
  let y;
  let m;
  let d;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (r) [, y, m, d] = r;
  else if ((r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(s))) {
    [, d, m, y] = r;
    if (y.length === 2) y = `20${y}`;
  } else return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const dt = new Date(`${iso}T12:00:00Z`);
  return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== iso ? null : iso;
}

function parseTipo(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (s.startsWith('rec')) return 'recibo';
  if (s.startsWith('fac')) return 'factura';
  return null;
}

const texto = (v, max = 200) => String(v ?? '').trim().slice(0, max);

function normalizar(body) {
  const tipo = parseTipo(body.tipo);
  if (!tipo) throw bad('Elegí si es recibo o factura');
  const fecha = parseFecha(body.fecha);
  if (!fecha) throw bad('Fecha inválida');
  const numero = texto(body.numero, 60);
  if (!numero) throw bad('Falta el número del comprobante');
  const importe = typeof body.importe === 'number' && Number.isInteger(body.importe) && body.centavos
    ? body.importe
    : parseImporte(body.importe);
  if (!importe) throw bad('Importe inválido');
  // Student the comprobante belongs to; empty = shared (a receipt that pays for several)
  const alumno = texto(body.alumno, 60).replace(/\s+/g, ' ');
  return { tipo, fecha, numero, importe, alumno, referencia: texto(body.referencia), nota: texto(body.nota, 1000) };
}

function duplicado(data, { tipo, numero }, exceptoId = null) {
  return Object.values(data.comprobantes).find((c) => c.tipo === tipo && c.numero === numero && c.id !== exceptoId);
}

// imputaciones: undefined -> automatic proposal for a new invoice; [] -> none
function crear(store, body, { ahora = new Date().toISOString() } = {}) {
  const c = normalizar(body);
  const dup = duplicado(store.data, c);
  if (dup) throw bad(`Ya existe ${c.tipo === 'recibo' ? 'el recibo' : 'la factura'} ${c.numero}`, 409);
  const comp = { id: store.newId(), ...c, adjunto: null, creado: ahora };
  let propuesta = null;
  if (c.tipo === 'factura') {
    let imps = body.imputaciones;
    if (imps === undefined) {
      propuesta = proponer(store.data, comp);
      imps = propuesta.imputaciones;
    }
    validar(store.data, comp, imps);
    store.data.comprobantes[comp.id] = comp;
    aplicar(store.data, comp.id, imps, { auto: body.imputaciones === undefined, ahora, nuevoId: () => store.newId() });
  } else {
    store.data.comprobantes[comp.id] = comp;
  }
  return { comp, propuesta };
}

function editar(store, id, body) {
  const actual = store.data.comprobantes[id];
  if (!actual) throw bad('Comprobante inexistente', 404);
  const c = normalizar({ ...actual, centavos: true, ...body, tipo: actual.tipo });
  if (duplicado(store.data, c, id)) throw bad(`Ya existe otro comprobante con el número ${c.numero}`, 409);
  const nuevo = { ...actual, ...c };
  if (nuevo.tipo === 'factura') {
    const imps = body.imputaciones ?? store.data.imputaciones.filter((i) => i.factura === id).map(({ recibo, monto }) => ({ recibo, monto }));
    validar(store.data, nuevo, imps);
    store.data.comprobantes[id] = nuevo;
    if (body.imputaciones) aplicar(store.data, id, imps, { nuevoId: () => store.newId() });
  } else {
    const imputado = store.data.imputaciones.filter((i) => i.recibo === id).reduce((s, i) => s + i.monto, 0);
    for (const imp of store.data.imputaciones.filter((i) => i.recibo === id)) {
      const f = store.data.comprobantes[imp.factura];
      if (nuevo.alumno && f.alumno && f.alumno !== nuevo.alumno) {
        throw bad(`El recibo ya está imputado a la factura ${f.numero} de ${f.alumno}`);
      }
    }
    if (nuevo.importe < imputado) {
      throw bad('El recibo ya tiene imputado más que el nuevo importe: primero corregí las facturas que lo usan');
    }
    store.data.comprobantes[id] = nuevo;
  }
  return nuevo;
}

function borrar(store, id) {
  if (!store.data.comprobantes[id]) throw bad('Comprobante inexistente', 404);
  delete store.data.comprobantes[id];
  store.data.imputaciones = store.data.imputaciones.filter((i) => i.factura !== id && i.recibo !== id);
  store.deleteAdjunto(id);
}

// Rows pasted from a spreadsheet (tab, ";" or "," separated): Fecha, Comprobante,
// Número, Importe, Referencia [, anything else is ignored]. A header row is skipped.
// `alumno` applies to every row. Receipts go in first; then each invoice, oldest first, gets its automatic matching.
function importar(store, textoPegado, { alumno = '', ahora = new Date().toISOString() } = {}) {
  const lineas = String(textoPegado || '').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const filas = [];
  const errores = [];
  for (const [n, linea] of lineas.entries()) {
    const sep = linea.includes('\t') ? '\t' : linea.includes(';') ? ';' : ',';
    const cols = linea.split(sep).map((s) => s.trim());
    if (n === 0 && /fecha/i.test(cols[0])) continue;
    try {
      filas.push(normalizar({ fecha: cols[0], tipo: cols[1], numero: cols[2], importe: cols[3], referencia: cols[4], alumno }));
    } catch (err) {
      errores.push(`Línea ${n + 1}: ${err.message}`);
    }
  }
  let recibos = 0;
  let facturas = 0;
  let repetidos = 0;
  const orden = filas.sort((a, b) => (a.tipo === b.tipo ? a.fecha.localeCompare(b.fecha) : a.tipo === 'recibo' ? -1 : 1));
  for (const f of orden) {
    if (duplicado(store.data, f)) {
      repetidos++;
      continue;
    }
    crear(store, { ...f, importe: f.importe, centavos: true }, { ahora });
    if (f.tipo === 'recibo') recibos++;
    else facturas++;
  }
  return { recibos, facturas, repetidos, errores };
}

module.exports = { crear, editar, borrar, importar, parseImporte, parseFecha, normalizar };
