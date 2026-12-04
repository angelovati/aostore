// Public series used to compare incomes: dollar quotes (ArgentinaDatos), the consumer
// price index (INDEC, through datos.gob.ar, extended with ArgentinaDatos' monthly
// inflation), the CER and the UVA (BCRA). Each source is refreshed on its own: when one fails the
// previous copy is kept.

const URLS = {
  dolar: (casa) => `https://api.argentinadatos.com/v1/cotizaciones/dolares/${casa}`,
  ipc: 'https://apis.datos.gob.ar/series/api/series/?ids=148.3_INIVELNAL_DICI_M_26&limit=5000&format=json',
  inflacion: 'https://api.argentinadatos.com/v1/finanzas/indices/inflacion',
  cer: (offset) => `https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/30?desde=2002-01-01&limit=3000&offset=${offset}`,
  uva: (offset) => `https://api.bcra.gob.ar/estadisticas/v4.0/monetarias/31?desde=2016-03-01&limit=3000&offset=${offset}`,
};

const CASAS = {
  oficial: 'Oficial',
  bolsa: 'MEP',
  blue: 'Blue',
};

const IPC_DESDE = '2003-01';
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isFecha = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);

// [{fecha, compra, venta}] -> [[fecha, compra, venta]] ascending, one per day
function parseDolar(json) {
  if (!Array.isArray(json)) throw new Error('respuesta inesperada');
  const byDay = new Map();
  for (const r of json) {
    if (!r || !isFecha(r.fecha)) continue;
    const venta = isNum(r.venta) && r.venta > 0 ? r.venta : null;
    const compra = isNum(r.compra) && r.compra > 0 ? r.compra : venta;
    if (venta == null) continue;
    byDay.set(r.fecha, [r.fecha, compra, venta]);
  }
  if (!byDay.size) throw new Error('sin cotizaciones');
  return [...byDay.values()].sort((a, b) => a[0].localeCompare(b[0]));
}

// datos.gob.ar series -> [['YYYY-MM', level]]
function parseIpcSerie(json) {
  if (!json || !Array.isArray(json.data)) throw new Error('respuesta inesperada');
  const out = json.data
    .filter((r) => Array.isArray(r) && isFecha(r[0]) && isNum(r[1]))
    .map((r) => [r[0].slice(0, 7), r[1]])
    .sort((a, b) => a[0].localeCompare(b[0]));
  if (!out.length) throw new Error('sin datos');
  return out;
}

// [{fecha: 'YYYY-MM-31', valor: 2.1}] -> [['YYYY-MM', 2.1]]
function parseInflacion(json) {
  if (!Array.isArray(json)) throw new Error('respuesta inesperada');
  const out = json
    .filter((r) => r && isFecha(r.fecha) && isNum(r.valor))
    .map((r) => [r.fecha.slice(0, 7), r.valor])
    .sort((a, b) => a[0].localeCompare(b[0]));
  if (!out.length) throw new Error('sin datos');
  return out;
}

function nextMes(m, d = 1) {
  const [y, mm] = m.split('-').map(Number);
  const t = y * 12 + (mm - 1) + d;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

// Index levels by month: the official series, extended backwards and forwards with the
// monthly inflation rates. Only ratios between months are used, so the base is irrelevant.
function combineIpc(niveles, inflacion) {
  const lvl = new Map(niveles || []);
  const inf = new Map(inflacion || []);
  if (!lvl.size) {
    if (!inf.size) return [];
    // No official series: chain the monthly rates from 100
    const meses = [...inf.keys()].sort().filter((m) => m >= IPC_DESDE);
    let v = 100;
    lvl.set(nextMes(meses[0], -1), v);
    for (const m of meses) { v *= 1 + inf.get(m) / 100; lvl.set(m, v); }
  } else {
    const keys = [...lvl.keys()].sort();
    // forward
    let m = keys[keys.length - 1];
    while (inf.has(nextMes(m))) { const n = nextMes(m); lvl.set(n, lvl.get(m) * (1 + inf.get(n) / 100)); m = n; }
    // backwards: level(m-1) = level(m) / (1 + rate(m))
    m = keys[0];
    while (inf.has(m) && nextMes(m, -1) >= IPC_DESDE) { lvl.set(nextMes(m, -1), lvl.get(m) / (1 + inf.get(m) / 100)); m = nextMes(m, -1); }
  }
  return [...lvl.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([k, v]) => [k, Math.round(v * 1e6) / 1e6]);
}

// BCRA v4 pages -> [[fecha, valor]] ascending
function parseCer(pages) {
  const byDay = new Map();
  for (const json of pages) {
    const det = json?.results?.[0]?.detalle;
    if (!Array.isArray(det)) throw new Error('respuesta inesperada');
    for (const r of det) if (r && isFecha(r.fecha) && isNum(r.valor)) byDay.set(r.fecha, r.valor);
  }
  if (!byDay.size) throw new Error('sin datos');
  return [...byDay.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(45000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

// All pages of a BCRA v4 series (URLS.cer or URLS.uva)
async function fetchBcraPages(fetchFn, urlFn) {
  const pages = [];
  for (let offset = 0; offset < 30000; offset += 3000) {
    const json = await getJson(fetchFn, urlFn(offset));
    pages.push(json);
    const count = json?.metadata?.resultset?.count ?? 0;
    if (offset + 3000 >= count) break;
  }
  return pages;
}

const lastOf = (arr) => (arr.length ? arr[arr.length - 1][0] : null);

// Refreshes every source into store.indicadores and saves it. Returns the source states.
async function actualizar(store, { fetch: fetchFn = globalThis.fetch, now = () => new Date() } = {}) {
  const ind = store.indicadores;
  const fuentes = { ...(ind.fuentes || {}) };
  // Drop quotes no longer offered (mayorista was removed in 0.2.0)
  ind.dolar = Object.fromEntries(Object.entries(ind.dolar || {}).filter(([k]) => CASAS[k]));
  for (const k of Object.keys(fuentes)) if (k.startsWith('dolar_') && !CASAS[k.slice(6)]) delete fuentes[k];
  const mark = (key, fn) => fn().then(
    (hasta) => { fuentes[key] = { ok: true, actualizado: now().toISOString(), hasta, error: null }; },
    (err) => {
      const prev = fuentes[key] || {};
      fuentes[key] = { ...prev, ok: false, error: err.message || String(err), fallo: now().toISOString() };
    },
  );

  const tareas = Object.keys(CASAS).map((casa) => mark(`dolar_${casa}`, async () => {
    const serie = parseDolar(await getJson(fetchFn, URLS.dolar(casa)));
    ind.dolar = { ...ind.dolar, [casa]: serie };
    return lastOf(serie);
  }));

  // The raw IPC sources are kept too, so a failed one is replaced by its previous copy
  tareas.push(mark('ipc_indec', async () => { ind.ipcIndec = parseIpcSerie(await getJson(fetchFn, URLS.ipc)); return lastOf(ind.ipcIndec); }));
  tareas.push(mark('inflacion', async () => { ind.inflacion = parseInflacion(await getJson(fetchFn, URLS.inflacion)); return lastOf(ind.inflacion); }));
  tareas.push(mark('cer', async () => {
    ind.cer = parseCer(await fetchBcraPages(fetchFn, URLS.cer));
    return lastOf(ind.cer);
  }));
  tareas.push(mark('uva', async () => {
    ind.uva = parseCer(await fetchBcraPages(fetchFn, URLS.uva));
    return lastOf(ind.uva);
  }));
  await Promise.all(tareas);

  const ipc = combineIpc(ind.ipcIndec, ind.inflacion);
  if (ipc.length) ind.ipc = ipc;
  ind.fuentes = fuentes;
  ind.actualizado = now().toISOString();
  store.saveIndicadores();
  return fuentes;
}

module.exports = { actualizar, parseDolar, parseIpcSerie, parseInflacion, combineIpc, parseCer, nextMes, CASAS, URLS };
