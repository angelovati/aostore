// Validation and changes to the user's data: currencies, categories, accounts and incomes.
// Every function works on the plain data object and throws errors with an HTTP status.
const crypto = require('node:crypto');

const fail = (msg, status = 400) => Object.assign(new Error(msg), { status });
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MES = /^\d{4}-\d{2}$/;
const COLOR = /^#[0-9a-f]{6}$/i;
const TIPOS_CUENTA = ['banco', 'billetera', 'efectivo', 'broker', 'otra'];
const COTIZACIONES = ['base', 'dolar', 'manual'];
const PALETA = ['#2a78d6', '#eb6834', '#1a9e75', '#7a5cd6', '#d6a21a', '#d63a7a', '#3aa7c7', '#8f8e86'];

const newId = () => crypto.randomUUID().slice(0, 8);

function texto(v, campo, max = 60) {
  const s = String(v ?? '').trim();
  if (!s) throw fail(`Falta ${campo}`);
  if (s.length > max) throw fail(`${campo[0].toUpperCase()}${campo.slice(1)} es demasiado largo`);
  return s;
}

function numero(v, campo) {
  const n = typeof v === 'number' ? v : parseMonto(v);
  if (n == null || !Number.isFinite(n)) throw fail(`${campo} no es un número válido`);
  return n;
}

// "1.234,56", "1234.56", "1234,5", "US$ 1,000.50" -> number
function parseMonto(v) {
  if (v == null) return null;
  let s = String(v).replace(/[^\d.,-]/g, '');
  if (!s || !/\d/.test(s)) return null;
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) s = s.replace(/\./g, '').replace(',', '.');
  else if (lastDot > lastComma && lastComma >= 0) s = s.replace(/,/g, '');
  else if (lastDot >= 0 && /^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, ''); // "1.234.567"
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

const findBy = (list, key, val, what) => {
  const item = list.find((x) => x[key] === val);
  if (!item) throw fail(`${what} inexistente`, 404);
  return item;
};

function sameName(list, nombre, exceptId) {
  const n = nombre.toLocaleLowerCase('es');
  return list.find((x) => x.id !== exceptId && x.nombre.toLocaleLowerCase('es') === n);
}

// --- Currencies -------------------------------------------------------------

function upsertMoneda(data, body, codigoActual) {
  const codigo = codigoActual || texto(body.codigo, 'el código', 5).toUpperCase();
  if (!/^[A-Z]{3,5}$/.test(codigo)) throw fail('El código de la moneda va en letras, como EUR');
  const prev = data.monedas.find((m) => m.codigo === codigo);
  if (codigoActual && !prev) throw fail('Moneda inexistente', 404);
  if (!codigoActual && prev) throw fail(`La moneda ${codigo} ya existe`, 409);
  const fixed = { ARS: 'base', USD: 'dolar' }[codigo];
  const moneda = {
    codigo,
    nombre: texto(body.nombre, 'el nombre'),
    simbolo: texto(body.simbolo || codigo, 'el símbolo', 6),
    cotizacion: fixed || (body.cotizacion === 'manual' || !body.cotizacion ? 'manual' : null),
  };
  if (!COTIZACIONES.includes(moneda.cotizacion)) throw fail('Cotización inválida');
  if (prev) Object.assign(prev, moneda);
  else data.monedas.push(moneda);
  return moneda;
}

function deleteMoneda(data, codigo) {
  if (codigo === 'ARS' || codigo === 'USD') throw fail('El peso y el dólar no se pueden borrar', 409);
  findBy(data.monedas, 'codigo', codigo, 'Moneda');
  const usos = data.ingresos.filter((i) => i.moneda === codigo).length + data.cuentas.filter((c) => c.moneda === codigo).length;
  if (usos) throw fail(`La moneda ${codigo} se usa en ${usos} ingresos o cuentas: cambialos antes de borrarla`, 409);
  data.monedas = data.monedas.filter((m) => m.codigo !== codigo);
}

// --- Categories ---------------------------------------------------------------

function upsertCategoria(data, body, id) {
  const nombre = texto(body.nombre, 'el nombre');
  if (sameName(data.categorias, nombre, id)) throw fail(`Ya hay una categoría "${nombre}"`, 409);
  const color = COLOR.test(body.color || '') ? body.color.toLowerCase() : null;
  if (id) {
    const c = findBy(data.categorias, 'id', id, 'Categoría');
    c.nombre = nombre;
    if (color) c.color = color;
    return c;
  }
  const c = { id: newId(), nombre, color: color || PALETA[data.categorias.length % PALETA.length] };
  data.categorias.push(c);
  return c;
}

function deleteCategoria(data, id) {
  findBy(data.categorias, 'id', id, 'Categoría');
  const usos = data.ingresos.filter((i) => i.categoria === id).length;
  if (usos) throw fail(`La categoría tiene ${usos} ingresos: pasalos a otra antes de borrarla`, 409);
  data.categorias = data.categorias.filter((c) => c.id !== id);
}

// --- Accounts -----------------------------------------------------------------

function upsertCuenta(data, body, id) {
  const nombre = texto(body.nombre, 'el nombre');
  if (sameName(data.cuentas, nombre, id)) throw fail(`Ya hay una cuenta "${nombre}"`, 409);
  const tipo = TIPOS_CUENTA.includes(body.tipo) ? body.tipo : 'otra';
  const moneda = String(body.moneda || 'ARS');
  findBy(data.monedas, 'codigo', moneda, 'Moneda');
  if (id) {
    const c = findBy(data.cuentas, 'id', id, 'Cuenta');
    Object.assign(c, { nombre, tipo, moneda });
    return c;
  }
  const c = { id: newId(), nombre, tipo, moneda };
  data.cuentas.push(c);
  return c;
}

function deleteCuenta(data, id) {
  findBy(data.cuentas, 'id', id, 'Cuenta');
  const usos = data.ingresos.filter((i) => i.cuenta === id).length;
  if (usos) throw fail(`La cuenta tiene ${usos} ingresos: pasalos a otra antes de borrarla`, 409);
  data.cuentas = data.cuentas.filter((c) => c.id !== id);
}

// --- Incomes ------------------------------------------------------------------

function validIngreso(data, body) {
  const fecha = String(body.fecha || '');
  if (!FECHA.test(fecha) || Number.isNaN(Date.parse(fecha))) throw fail('La fecha de cobro no es válida');
  const periodo = body.periodo ? String(body.periodo) : fecha.slice(0, 7);
  if (!MES.test(periodo)) throw fail('El mes al que corresponde no es válido');
  findBy(data.categorias, 'id', body.categoria, 'Categoría');
  const cuenta = body.cuenta ? findBy(data.cuentas, 'id', body.cuenta, 'Cuenta') : null;
  const moneda = findBy(data.monedas, 'codigo', String(body.moneda || cuenta?.moneda || 'ARS'), 'Moneda');
  const monto = numero(body.monto, 'El monto');
  if (monto <= 0) throw fail('El monto tiene que ser mayor que cero');
  let tipoCambio = body.tipoCambio === '' || body.tipoCambio == null ? null : numero(body.tipoCambio, 'El tipo de cambio');
  if (tipoCambio != null && tipoCambio <= 0) throw fail('El tipo de cambio tiene que ser mayor que cero');
  if (moneda.cotizacion === 'base') tipoCambio = null;
  if (moneda.cotizacion === 'manual' && tipoCambio == null) {
    throw fail(`Para ${moneda.codigo} hace falta el tipo de cambio (pesos por cada ${moneda.simbolo})`);
  }
  return {
    fecha,
    periodo,
    categoria: body.categoria,
    cuenta: cuenta ? cuenta.id : null,
    moneda: moneda.codigo,
    monto: Math.round(monto * 100) / 100,
    tipoCambio,
    nota: String(body.nota ?? '').trim().slice(0, 200),
  };
}

function upsertIngreso(data, body, id) {
  const v = validIngreso(data, body);
  if (id) {
    const i = findBy(data.ingresos, 'id', id, 'Ingreso');
    Object.assign(i, v);
    return i;
  }
  const i = { id: newId(), ...v };
  data.ingresos.push(i);
  return i;
}

function deleteIngreso(data, id) {
  findBy(data.ingresos, 'id', id, 'Ingreso');
  data.ingresos = data.ingresos.filter((i) => i.id !== id);
}

// --- CSV ----------------------------------------------------------------------

const CSV_COLS = ['fecha', 'periodo', 'categoria', 'cuenta', 'moneda', 'monto', 'tipo_cambio', 'nota'];

function csvCell(v) {
  const s = String(v ?? '');
  return /[";\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Semicolon separated with decimal comma, the way Excel in Spanish opens it
function exportCsv(data) {
  const cat = Object.fromEntries(data.categorias.map((c) => [c.id, c.nombre]));
  const cta = Object.fromEntries(data.cuentas.map((c) => [c.id, c.nombre]));
  const dec = (n) => (n == null ? '' : String(n).replace('.', ','));
  const rows = [...data.ingresos]
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
    .map((i) => [i.fecha, i.periodo, cat[i.categoria], cta[i.cuenta] || '', i.moneda, dec(i.monto), dec(i.tipoCambio), i.nota].map(csvCell).join(';'));
  return `﻿${CSV_COLS.join(';')}\n${rows.join('\n')}${rows.length ? '\n' : ''}`;
}

function parseCsv(text) {
  const src = String(text).replace(/^﻿/, '');
  const first = src.split(/\r?\n/, 1)[0];
  const sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : (first.includes('\t') ? '\t' : ',');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cell += '"'; i++; } else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(cell); cell = ''; } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim()));
}

// "31/12/2026" or "2026-12-31" -> "2026-12-31"; "12/2026" or "2026-12" -> "2026-12"
function normFecha(s) {
  const t = String(s || '').trim();
  let m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(t);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  return t;
}
function normMes(s) {
  const t = String(s || '').trim();
  const m = /^(\d{1,2})[/-](\d{4})$/.exec(t);
  return m ? `${m[2]}-${m[1].padStart(2, '0')}` : t;
}

// Adds every row as a new income; unknown categories and accounts are created.
// All rows are checked first: with any error nothing is imported.
function importCsv(data, text) {
  const rows = parseCsv(text);
  if (rows.length < 2) throw fail('El archivo no tiene filas para importar');
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, '_').replace('tipo_de_cambio', 'tipo_cambio'));
  const col = (name) => head.indexOf(name);
  for (const req of ['fecha', 'categoria', 'monto']) {
    if (col(req) < 0) throw fail(`Falta la columna "${req}". Columnas: ${CSV_COLS.join(';')}`);
  }
  const draft = JSON.parse(JSON.stringify(data));
  const errores = [];
  let creadas = 0;
  rows.slice(1).forEach((r, n) => {
    const get = (name) => (col(name) >= 0 ? (r[col(name)] || '').trim() : '');
    try {
      const catName = get('categoria');
      let cat = draft.categorias.find((c) => c.nombre.toLocaleLowerCase('es') === catName.toLocaleLowerCase('es'));
      if (!cat) { cat = upsertCategoria(draft, { nombre: catName }); creadas++; }
      const ctaName = get('cuenta');
      let cta = null;
      const moneda = (get('moneda') || 'ARS').toUpperCase();
      if (ctaName) {
        cta = draft.cuentas.find((c) => c.nombre.toLocaleLowerCase('es') === ctaName.toLocaleLowerCase('es'));
        if (!cta) { cta = upsertCuenta(draft, { nombre: ctaName, moneda, tipo: 'otra' }); creadas++; }
      }
      upsertIngreso(draft, {
        fecha: normFecha(get('fecha')),
        periodo: normMes(get('periodo')) || undefined,
        categoria: cat.id,
        cuenta: cta?.id,
        moneda,
        monto: get('monto'),
        tipoCambio: get('tipo_cambio'),
        nota: get('nota'),
      });
    } catch (err) {
      errores.push(`Fila ${n + 2}: ${err.message}`);
    }
  });
  if (errores.length) throw fail(`No se importó nada. ${errores.slice(0, 5).join(' · ')}${errores.length > 5 ? ` · y ${errores.length - 5} errores más` : ''}`);
  const importados = draft.ingresos.length - data.ingresos.length;
  Object.assign(data, draft);
  return { importados, creadas };
}

module.exports = {
  parseMonto, upsertMoneda, deleteMoneda, upsertCategoria, deleteCategoria, upsertCuenta, deleteCuenta,
  upsertIngreso, deleteIngreso, exportCsv, importCsv, parseCsv, TIPOS_CUENTA,
};
