const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./lib/store');
const model = require('./lib/model');
const { panel } = require('./lib/calc');
const { actualizar, CASAS } = require('./lib/indicadores');
const { createBackup, restoreBackup } = require('./lib/backup');
const { version: VERSION } = require('./package.json');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// chart.js does not export its browser build, so it is read from its folder in node_modules
const CHART_JS = path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
// Local hour (0-23, in TZ) of the daily refresh of the indicators
const HORA = Math.min(23, Math.max(0, parseInt(process.env.HORA_REVISION || '9', 10) || 0));
const MAX_BACKUP = 20 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const store = new Store(DATA_DIR);
let running = null;

function localNow() {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return { date: local.toISOString().slice(0, 10), hour: d.getHours() };
}
const localDateOf = (iso) => {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

function refresh(origen) {
  if (running) return running;
  console.log(`Actualizando indicadores (${origen})…`);
  running = actualizar(store)
    .then((fuentes) => {
      const mal = Object.entries(fuentes).filter(([, f]) => !f.ok).map(([k, f]) => `${k}: ${f.error}`);
      console.log(mal.length ? `Indicadores actualizados con errores: ${mal.join(' · ')}` : 'Indicadores actualizados');
      return fuentes;
    })
    .catch((err) => console.error('Error al actualizar indicadores:', err))
    .finally(() => { running = null; });
  return running;
}

// Once a day after HORA, and right away when there is nothing yet; after a failure,
// retried every hour.
function tick() {
  if (running) return;
  const { date, hour } = localNow();
  const ind = store.indicadores;
  if (!ind.actualizado) return refresh('primera vez');
  const fallo = Object.values(ind.fuentes || {}).some((f) => !f.ok);
  const hace = Date.now() - new Date(ind.actualizado).getTime();
  if (fallo && hace > 3600e3) return refresh('reintento');
  if (localDateOf(ind.actualizado) !== date && hour >= HORA) return refresh('diaria');
}

function estado() {
  const ind = store.indicadores;
  const { data } = store;
  const periodos = data.ingresos.map((i) => i.periodo).sort();
  return {
    version: VERSION,
    hoy: localNow().date,
    horaRevision: HORA,
    actualizando: Boolean(running),
    casas: CASAS,
    indicadores: {
      actualizado: ind.actualizado,
      fuentes: ind.fuentes || {},
      ipcHasta: ind.ipc?.length ? ind.ipc[ind.ipc.length - 1][0] : null,
      cerHasta: ind.cer?.length ? ind.cer[ind.cer.length - 1][0] : null,
      uvaHasta: ind.uva?.length ? ind.uva[ind.uva.length - 1][0] : null,
    },
    monedas: data.monedas,
    categorias: data.categorias.map((c) => ({ ...c, usos: data.ingresos.filter((i) => i.categoria === c.id).length })),
    cuentas: data.cuentas.map((c) => ({ ...c, usos: data.ingresos.filter((i) => i.cuenta === c.id).length })),
    resumen: { ingresos: data.ingresos.length, desde: periodos[0] || null, hasta: periodos[periodos.length - 1] || null },
  };
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body === undefined ? '' : typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
}

async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw Object.assign(new Error('El archivo es demasiado grande'), { status: 413 });
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readBody(req) {
  const raw = (await readRaw(req, 1e5)).toString('utf8');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
}

// Runs a change on the data and saves it; returns the new state
const change = (fn) => async (req, params) => {
  const body = ['POST', 'PUT'].includes(req.method) ? await readBody(req) : {};
  const result = fn(store.data, body, ...params.map(decodeURIComponent));
  store.save();
  return { resultado: result ?? null, ...estado() };
};

const ID = '([\\w-]{1,40})';
const routes = [
  ['GET', /^\/api\/estado$/, () => estado()],
  ['GET', /^\/api\/panel$/, (req, p, url) => panel(store.data, store.indicadores, {
    categorias: (url.searchParams.get('categorias') || '').split(',').filter(Boolean),
    casa: CASAS[url.searchParams.get('dolar')] ? url.searchParams.get('dolar') : 'oficial',
    meses: url.searchParams.get('meses') || 0,
    desde: url.searchParams.get('desde') || undefined,
    hasta: url.searchParams.get('hasta') || undefined,
    hoy: localNow().date,
  })],
  ['GET', /^\/api\/ingresos$/, () => [...store.data.ingresos].sort((a, b) => b.fecha.localeCompare(a.fecha) || b.periodo.localeCompare(a.periodo))],
  ['POST', /^\/api\/ingresos$/, change((d, b) => model.upsertIngreso(d, b))],
  ['PUT', new RegExp(`^/api/ingresos/${ID}$`), change((d, b, id) => model.upsertIngreso(d, b, id))],
  ['DELETE', new RegExp(`^/api/ingresos/${ID}$`), change((d, b, id) => model.deleteIngreso(d, id))],
  ['POST', /^\/api\/categorias$/, change((d, b) => model.upsertCategoria(d, b))],
  ['PUT', new RegExp(`^/api/categorias/${ID}$`), change((d, b, id) => model.upsertCategoria(d, b, id))],
  ['DELETE', new RegExp(`^/api/categorias/${ID}$`), change((d, b, id) => model.deleteCategoria(d, id))],
  ['POST', /^\/api\/cuentas$/, change((d, b) => model.upsertCuenta(d, b))],
  ['PUT', new RegExp(`^/api/cuentas/${ID}$`), change((d, b, id) => model.upsertCuenta(d, b, id))],
  ['DELETE', new RegExp(`^/api/cuentas/${ID}$`), change((d, b, id) => model.deleteCuenta(d, id))],
  ['POST', /^\/api\/monedas$/, change((d, b) => model.upsertMoneda(d, b))],
  ['PUT', /^\/api\/monedas\/([A-Z]{3,5})$/, change((d, b, c) => model.upsertMoneda(d, b, c))],
  ['DELETE', /^\/api\/monedas\/([A-Z]{3,5})$/, change((d, b, c) => model.deleteMoneda(d, c))],
  ['POST', /^\/api\/indicadores$/, async () => { await refresh('manual'); return estado(); }],
  // Adds the incomes of a CSV file (raw body)
  ['POST', /^\/api\/importar$/, async (req) => {
    const r = model.importCsv(store.data, (await readRaw(req, 5e6)).toString('utf8'));
    store.save();
    console.log(`CSV importado: ${r.importados} ingresos`);
    return { resultado: r, ...estado() };
  }],
  // Replaces all the data with a .zip made by GET /api/backup (raw body)
  ['POST', /^\/api\/backup$/, async (req) => {
    const r = restoreBackup(store, await readRaw(req, MAX_BACKUP), { version: VERSION });
    console.log(`Backup restaurado: ${r.ingresos} ingresos`);
    return { resultado: r, ...estado() };
  }],
];

function serveFile(res, file, type, extra = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'No encontrado' });
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, ...extra });
    fs.createReadStream(file).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  try {
    for (const [method, re, handler] of routes) {
      const m = re.exec(url.pathname);
      if (m && req.method === method) return send(res, 200, await handler(req, m.slice(1), url));
    }
    if (req.method === 'GET' && url.pathname === '/api/ingresos.csv') {
      res.writeHead(200, {
        'Content-Type': 'text/csv; charset=utf-8',
        'Content-Disposition': `attachment; filename="ingresos-${localNow().date}.csv"`,
        'Cache-Control': 'no-store',
      });
      return res.end(model.exportCsv(store.data));
    }
    if (req.method === 'GET' && url.pathname === '/api/backup') {
      const zip = createBackup(store, { version: VERSION });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': zip.length,
        'Content-Disposition': `attachment; filename="ingresos-backup-${localNow().date}.zip"`,
        'Cache-Control': 'no-store',
      });
      return res.end(zip);
    }
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: 'No encontrado' });
    if (req.method !== 'GET') return send(res, 405, { error: 'Método no permitido' });
    if (url.pathname === '/vendor/chart.umd.js') {
      return serveFile(res, CHART_JS, MIME['.js'], { 'Cache-Control': 'max-age=86400' });
    }
    const rel = url.pathname === '/' ? 'index.html' : path.normalize(url.pathname).replace(/^[/\\]+/, '');
    const file = path.join(PUBLIC_DIR, rel);
    if (!file.startsWith(PUBLIC_DIR + path.sep)) return send(res, 404, { error: 'No encontrado' });
    return serveFile(res, file, MIME[path.extname(file)] || 'application/octet-stream');
  } catch (err) {
    if (!err.status) console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, () => {
  console.log(`Ingresos escuchando en el puerto ${PORT} (indicadores todos los días a las ${HORA} h)`);
  tick();
  setInterval(tick, 10 * 60 * 1000).unref();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
