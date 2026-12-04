// Monthly income series and their comparison with the dollar, the CPI, the CER and the UVA.
const { nextMes } = require('./indicadores');

// Last [fecha, ...] row on or before `key` in an ascending array (binary search)
function onOrBefore(rows, key) {
  if (!rows || !rows.length || key < rows[0][0]) return null;
  let lo = 0;
  let hi = rows.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (rows[mid][0] <= key) lo = mid; else hi = mid - 1;
  }
  return rows[lo];
}

function finDeMes(mes) {
  const [y, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

function mesesEntre(desde, hasta) {
  const out = [];
  for (let m = desde; m <= hasta && out.length < 1200; m = nextMes(m)) out.push(m);
  return out;
}

// Value of one income in pesos and in dollars. Dollars bought with pesos use the
// selling quote; dollars received and turned into pesos use the buying quote.
function convertir(ing, monedas, dolarRows) {
  const moneda = monedas[ing.moneda] || { cotizacion: 'manual' };
  const q = onOrBefore(dolarRows, ing.fecha);
  if (moneda.cotizacion === 'base') return { ars: ing.monto, usd: q ? ing.monto / q[2] : null };
  if (moneda.cotizacion === 'dolar') {
    const ars = ing.tipoCambio ? ing.monto * ing.tipoCambio : q ? ing.monto * q[1] : null;
    return { ars, usd: ing.monto };
  }
  if (!ing.tipoCambio) return { ars: null, usd: null };
  const ars = ing.monto * ing.tipoCambio;
  return { ars, usd: q ? ars / q[2] : null };
}

const r2 = (v) => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);
const ratio = (a, b) => (a == null || b == null || !b ? null : (a / b) * 100);

/**
 * @param data      user data (monedas, categorias, ingresos)
 * @param ind       indicadores cache (dolar, ipc, cer, uva)
 * @param opts.categorias  category ids to include (empty: all)
 * @param opts.casa        dollar quote: oficial | bolsa | blue
 * @param opts.meses       how many months back from `hasta` (0: since the first income)
 * @param opts.hasta       last month (default: last month with incomes)
 * @param opts.desde       first month; with it, `meses` is ignored (custom range)
 * @param opts.hoy         today, YYYY-MM-DD
 */
function panel(data, ind, opts = {}) {
  const hoy = opts.hoy || new Date().toISOString().slice(0, 10);
  const casa = ind.dolar?.[opts.casa] ? opts.casa : 'oficial';
  const dolarRows = ind.dolar?.[casa] || [];
  const ipc = new Map(ind.ipc || []);
  const ipcUltimo = ind.ipc?.length ? ind.ipc[ind.ipc.length - 1][0] : null;
  const cats = new Set(opts.categorias?.length ? opts.categorias : data.categorias.map((c) => c.id));
  const monedas = Object.fromEntries(data.monedas.map((m) => [m.codigo, m]));
  const ingresos = data.ingresos.filter((i) => cats.has(i.categoria));

  const periodos = ingresos.map((i) => i.periodo).sort();
  const esMes = (v) => /^\d{4}-\d{2}$/.test(v || '');
  let hasta = esMes(opts.hasta) ? opts.hasta : periodos[periodos.length - 1] || hoy.slice(0, 7);
  const n = Number(opts.meses) > 0 ? Number(opts.meses) : 0;
  let desde = esMes(opts.desde) ? opts.desde : n ? nextMes(hasta, -(n - 1)) : periodos[0] || hasta;
  if (desde > hasta) [desde, hasta] = [hasta, desde];
  const meses = mesesEntre(desde, hasta).map((mes) => ({ mes, ars: 0, usd: 0, cantidad: 0, sinCotizacion: 0, porCategoria: {} }));
  const idx = new Map(meses.map((m, i) => [m.mes, i]));

  for (const ing of ingresos) {
    const i = idx.get(ing.periodo);
    if (i == null) continue;
    const m = meses[i];
    const { ars, usd } = convertir(ing, monedas, dolarRows);
    m.cantidad++;
    if (ars == null || usd == null) m.sinCotizacion++;
    if (ars != null) {
      m.ars += ars;
      m.porCategoria[ing.categoria] = (m.porCategoria[ing.categoria] || 0) + ars;
    }
    if (usd != null) m.usd += usd;
  }

  // Indicators per month: CPI level, CER, UVA and dollar at the end of the month (or today)
  for (const m of meses) {
    const corte = finDeMes(m.mes) < hoy ? finDeMes(m.mes) : hoy;
    m.ipc = ipc.get(m.mes) ?? null;
    m.cer = onOrBefore(ind.cer, corte)?.[1] ?? null;
    m.uva = onOrBefore(ind.uva || [], corte)?.[1] ?? null;
    const q = onOrBefore(dolarRows, corte);
    m.dolar = q ? q[2] : null;
    // Pesos at prices of the last month with a CPI (months after it are left as they are)
    const ref = ipcUltimo ? ipc.get(ipcUltimo) : null;
    m.ipcEstimado = m.ipc == null;
    m.real = m.ipc && ref ? m.ars * (ref / m.ipc) : m.ars;
  }

  const base = meses.find((m) => m.ars > 0) || null;
  for (const m of meses) {
    const con = m.ars > 0;
    m.indice = {
      ingreso: con && base ? ratio(m.ars, base.ars) : null,
      usd: con && base ? ratio(m.usd, base.usd) : null,
      ipc: base ? ratio(m.ipc, base.ipc) : null,
      cer: base ? ratio(m.cer, base.cer) : null,
      uva: base ? ratio(m.uva, base.uva) : null,
      dolar: base ? ratio(m.dolar, base.dolar) : null,
    };
    // Purchasing power: income index over each indicator's index (100 = kept the pace)
    m.poder = {
      ipc: ratio(m.indice.ingreso, m.indice.ipc),
      cer: ratio(m.indice.ingreso, m.indice.cer),
      uva: ratio(m.indice.ingreso, m.indice.uva),
      dolar: ratio(m.indice.ingreso, m.indice.dolar),
    };
    m.ars = r2(m.ars);
    m.usd = r2(m.usd);
    m.real = r2(m.real);
    for (const k of Object.keys(m.porCategoria)) m.porCategoria[k] = r2(m.porCategoria[k]);
    for (const g of [m.indice, m.poder]) for (const k of Object.keys(g)) g[k] = g[k] == null ? null : Math.round(g[k] * 100) / 100;
  }

  return {
    desde, hasta, casa, base: base?.mes || null, ipcUltimo,
    categorias: [...cats],
    meses,
  };
}

module.exports = { panel, convertir, onOrBefore, finDeMes, mesesEntre };
