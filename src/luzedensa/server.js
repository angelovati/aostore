const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./lib/store');
const { syncOnce, reparseIfNeeded } = require('./lib/sync');
const { createBackup, restoreBackup } = require('./lib/backup');
const { version: VERSION } = require('./package.json');
const MAX_BACKUP = 200 * 1024 * 1024;

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// chart.js does not export its browser build, so it is read from its folder in node_modules
const CHART_JS = path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
// Only bills issued from this date on are tracked
const DESDE = /^\d{4}-\d{2}-\d{2}$/.test(process.env.DESDE || '') ? process.env.DESDE : '2026-06-01';
// Local hour (0-23, in TZ) of the daily check
const HORA = Math.min(23, Math.max(0, parseInt(process.env.HORA_REVISION || '8', 10) || 0));
// A payment marked by hand that the site still does not show after this many days gets flagged
const DIAS_AVISO_PAGO = parseInt(process.env.DIAS_AVISO_PAGO || '5', 10);

// Credentials come from the environment. PWD is also the variable shells use for the
// current directory: when it holds that path instead of a password it is ignored.
function credentials() {
  const usuario = (process.env.USR || '').trim();
  let clave = process.env.PWD || '';
  if (clave && (clave === process.cwd() || clave === process.env.INIT_CWD)) clave = '';
  return { usuario, clave };
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.webmanifest': 'application/manifest+json',
};

const store = new Store(DATA_DIR);
let running = null;

function runSync(origen) {
  if (running) return running;
  const { usuario, clave } = credentials();
  console.log(`Revisando facturas (${origen})…`);
  running = syncOnce({ store, usuario, clave, desde: DESDE })
    .then((r) => {
      if (r.ok) {
        console.log(`Revisión terminada: ${r.nuevas.length} nuevas, ${r.pdfsDescargados.length} PDF descargados`);
      }
      return r;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

// Local date and hour in the container's time zone (TZ)
function localNow() {
  const d = new Date();
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return { date: local.toISOString().slice(0, 10), hour: d.getHours() };
}

function localDateOf(iso) {
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

// Once a day after HORA; after a failure, retried every hour
function tick() {
  const { usuario, clave } = credentials();
  if (!usuario || !clave || running) return;
  const { date, hour } = localNow();
  const { ultima, ultimaExitosa } = store.data.sync;
  const doneToday = ultimaExitosa && localDateOf(ultimaExitosa) === date;
  const nunca = !ultimaExitosa;
  const recienFallo = ultima && !ultima.ok && Date.now() - new Date(ultima.fin).getTime() < 3600e3;
  if (recienFallo) return;
  if (nunca || (!doneToday && hour >= HORA)) runSync(nunca ? 'primera vez' : 'diaria');
}

function estado() {
  const { usuario, clave } = credentials();
  const hoy = localNow().date;
  const facturas = Object.values(store.data.facturas)
    .map((f) => {
      const pagada = (f.saldo ?? 0) <= 0;
      let situacion;
      if (pagada) situacion = 'pagada';
      else if (f.pagoProvisorio) situacion = 'pagada-provisoria';
      else if (f.vencimiento && f.vencimiento < hoy) situacion = 'vencida';
      else situacion = 'pendiente';
      const marcado = f.pagoProvisorio && !pagada ? f.pagoProvisorio.fecha : null;
      const sinImputar = marcado && (Date.parse(hoy) - Date.parse(marcado)) / 864e5 > DIAS_AVISO_PAGO;
      // The site's balance of an unpaid bill is already the 2nd due date amount (with the
      // surcharge): until the 1st due date the amount to pay is the bill amount.
      let aPagar = null;
      if (!pagada) aPagar = f.vencimiento && hoy <= f.vencimiento && f.importe != null ? f.importe : f.saldo;
      return { ...f, aPagar, situacion, pagoSinImputar: Boolean(sinImputar), tienePdf: store.hasPdf(f.nro) };
    })
    .sort((a, b) => (b.emision || '').localeCompare(a.emision || ''));
  return {
    config: {
      credenciales: Boolean(usuario && clave),
      usuario: usuario ? usuario.replace(/^(.{2}).*(@.*)$/, '$1…$2') : null,
      desde: DESDE,
      horaRevision: HORA,
      diasAvisoPago: DIAS_AVISO_PAGO,
    },
    revisando: Boolean(running),
    sync: { ultima: store.data.sync.ultima, ultimaExitosa: store.data.sync.ultimaExitosa },
    hoy,
    suministros: store.data.suministros || {},
    facturas,
  };
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readBody(req) {
  let data = '';
  for await (const chunk of req) {
    data += chunk;
    if (data.length > 1e5) throw Object.assign(new Error('Pedido demasiado grande'), { status: 413 });
  }
  try {
    return data ? JSON.parse(data) : {};
  } catch {
    throw Object.assign(new Error('JSON inválido'), { status: 400 });
  }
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

function factura(nro) {
  const f = store.data.facturas[nro];
  if (!f) throw Object.assign(new Error('Factura inexistente'), { status: 404 });
  return f;
}

const NRO = '(\\d{4}-\\d{8})';
const routes = [
  ['GET', /^\/api\/estado$/, () => estado()],
  ['POST', /^\/api\/revisar$/, async () => {
    await runSync('manual');
    return estado();
  }],
  // Marks a bill as paid until the site confirms it: { fecha: "AAAA-MM-DD" }
  ['POST', new RegExp(`^/api/facturas/${NRO}/pago$`), async (req, [nro]) => {
    const f = factura(nro);
    const { fecha } = await readBody(req);
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(fecha || '') ? fecha : localNow().date;
    if ((f.saldo ?? 0) <= 0) throw Object.assign(new Error('La factura ya figura pagada en la Oficina Virtual'), { status: 409 });
    f.pagoProvisorio = { fecha: dia, marcado: new Date().toISOString() };
    store.save();
    return estado();
  }],
  // Replaces all the data with a .zip made by GET /api/backup (raw body)
  ['POST', /^\/api\/backup$/, async (req) => {
    if (running) throw Object.assign(new Error('Hay una revisión en curso; probá en un minuto'), { status: 409 });
    const result = restoreBackup(store, await readRaw(req, MAX_BACKUP), { version: VERSION });
    await reparseIfNeeded(store);
    console.log(`Backup restaurado: ${result.facturas} facturas, ${result.pdfs} PDF`);
    return { restaurado: result, ...estado() };
  }],
  ['DELETE', new RegExp(`^/api/facturas/${NRO}/pago$`), (req, [nro]) => {
    const f = factura(nro);
    if (f.pagoProvisorio && !f.pagoProvisorio.confirmado) f.pagoProvisorio = null;
    store.save();
    return estado();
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
    if (url.pathname === '/api/backup' && req.method === 'GET') {
      const zip = createBackup(store, { version: VERSION });
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': zip.length,
        'Content-Disposition': `attachment; filename="luzedensa-backup-${localNow().date}.zip"`,
        'Cache-Control': 'no-store',
      });
      return res.end(zip);
    }
    const pdf = new RegExp(`^/pdf/${NRO}\\.pdf$`).exec(url.pathname);
    if (pdf && req.method === 'GET') {
      factura(pdf[1]);
      return serveFile(res, store.pdfPath(pdf[1]), 'application/pdf', {
        'Content-Disposition': `inline; filename="${pdf[1]}.pdf"`,
      });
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
  console.log(`Luz EDENSA escuchando en el puerto ${PORT} (facturas desde ${DESDE}, revisión diaria a las ${HORA} h)`);
  if (!credentials().clave || !credentials().usuario) {
    console.warn('Faltan USR y/o PWD: la app no puede revisar facturas hasta que se configuren');
  }
  await reparseIfNeeded(store);
  tick();
  setInterval(tick, 10 * 60 * 1000).unref();
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
