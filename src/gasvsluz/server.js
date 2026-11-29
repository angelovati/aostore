const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Fuentes } = require('./lib/fuentes');
const { serieMensual, KWH_POR_M3 } = require('./lib/modelo');
const { version: VERSION } = require('./package.json');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const CHART_JS = path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
// Inside umbrelOS every app container is reachable by its name on the shared network
const GAS_URL = process.env.GAS_URL || 'http://aostore-gasjunin_web_1:3000';
const LUZ_URL = process.env.LUZ_URL || 'http://aostore-luzedensa_web_1:3000';
const MAX_EDAD = 10 * 60 * 1000;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const fuentes = new Fuentes({ dir: DATA_DIR, urls: { gas: GAS_URL, luz: LUZ_URL } });
let leyendo = null;

function actualizar() {
  if (!leyendo) leyendo = fuentes.actualizar().finally(() => { leyendo = null; });
  return leyendo;
}

function datos() {
  const d = fuentes.data;
  const serie = serieMensual(d.gas && d.gas.facturas, d.luz && d.luz.facturas);
  const estado = (n) => {
    const f = d[n] || {};
    return {
      ok: Boolean(f.ok),
      url: n === 'gas' ? GAS_URL : LUZ_URL,
      actualizado: f.actualizado || null,
      ultimaRevision: f.ultimaRevision || null,
      facturas: (f.facturas || []).length,
      error: f.error || null,
    };
  };
  return {
    version: VERSION,
    fuentes: { gas: estado('gas'), luz: estado('luz') },
    kwhPorM3: KWH_POR_M3,
    meses: serie.meses,
    periodos: serie.periodos,
  };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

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
    if (url.pathname === '/api/datos' && req.method === 'GET') {
      if (fuentes.vencido(MAX_EDAD)) await actualizar();
      return send(res, 200, datos());
    }
    if (url.pathname === '/api/actualizar' && req.method === 'POST') {
      await actualizar();
      return send(res, 200, datos());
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
    send(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, async () => {
  console.log(`Gas vs Luz escuchando en el puerto ${PORT} (gas: ${GAS_URL}, luz: ${LUZ_URL})`);
  const d = await actualizar();
  for (const n of ['gas', 'luz']) {
    if (!d[n].ok) console.warn(d[n].error);
    else console.log(`${n}: ${d[n].facturas.length} facturas`);
  }
  setInterval(() => actualizar().catch(() => {}), 60 * 60 * 1000).unref();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
