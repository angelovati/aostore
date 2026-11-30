const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { Store } = require('./lib/store');
const { proponer, validar, aplicar, resumen } = require('./lib/conciliar');
const { crear, editar, borrar, importar, parseFecha } = require('./lib/comprobantes');
const { createBackup, restoreBackup } = require('./lib/backup');
const { version: VERSION } = require('./package.json');

const PORT = parseInt(process.env.PORT || '3000', 10);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
// chart.js does not export its browser build, so it is read from its folder in node_modules
const CHART_JS = path.join(__dirname, 'node_modules', 'chart.js', 'dist', 'chart.umd.js');
const MAX_ADJUNTO = 25 * 1024 * 1024;
const MAX_BACKUP = 500 * 1024 * 1024;
// Attachments allowed, by MIME type, with the extension used when downloading
const TIPOS = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/heic': 'heic',
  'image/heif': 'heif',
};

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
};

const store = new Store(DATA_DIR);

function hoy() {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

const estado = () => ({ version: VERSION, hoy: hoy(), ...resumen(store.data, { hoy: hoy() }) });

const bad = (msg, status = 400) => Object.assign(new Error(msg), { status });

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}

async function readRaw(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw bad('El archivo es demasiado grande', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function readBody(req) {
  const raw = (await readRaw(req, 2e6)).toString('utf8');
  try {
    return raw ? JSON.parse(raw) : {};
  } catch {
    throw bad('JSON inválido');
  }
}

function comp(id) {
  const c = store.data.comprobantes[id];
  if (!c) throw bad('Comprobante inexistente', 404);
  return c;
}

// Detects the file type from its first bytes; the browser's word is only a fallback
function tipoArchivo(buf, declarado) {
  if (buf.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.subarray(4, 8).toString() === 'ftyp' && /heic|heix|mif1|heif/.test(buf.subarray(8, 12).toString())) return 'image/heic';
  return TIPOS[declarado] && !declarado.startsWith('application/') ? declarado : null;
}

function nombreArchivo(c) {
  const base = `${c.tipo}-${c.fecha}-${c.numero}`.replace(/[^\w.-]+/g, '_');
  return `${base}.${TIPOS[c.adjunto.tipo] || 'bin'}`;
}

const ID = '([a-z0-9]{12})';
const routes = [
  ['GET', /^\/api\/estado$/, () => estado()],
  // Proposal for an invoice not saved yet (or being edited): { fecha, importe (cents), excluir? }
  ['POST', /^\/api\/proponer$/, async (req) => {
    const b = await readBody(req);
    const fecha = parseFecha(b.fecha);
    if (!fecha || !Number.isInteger(b.importe) || b.importe <= 0) throw bad('Fecha o importe inválidos');
    return proponer(store.data, { fecha, importe: b.importe, alumno: String(b.alumno || '').trim(), excluirFactura: b.excluir || null });
  }],
  ['POST', /^\/api\/comprobantes$/, async (req) => {
    const { comp: c, propuesta } = crear(store, await readBody(req));
    store.save();
    return { id: c.id, propuesta, ...estado() };
  }],
  ['PUT', new RegExp(`^/api/comprobantes/${ID}$`), async (req, [id]) => {
    editar(store, id, await readBody(req));
    store.save();
    return estado();
  }],
  ['DELETE', new RegExp(`^/api/comprobantes/${ID}$`), (req, [id]) => {
    borrar(store, id);
    store.save();
    return estado();
  }],
  // Replaces the imputaciones of an invoice: { imputaciones: [{ recibo, monto }] } or { auto: true }
  ['PUT', new RegExp(`^/api/comprobantes/${ID}/imputaciones$`), async (req, [id]) => {
    const f = comp(id);
    if (f.tipo !== 'factura') throw bad('Solo las facturas tienen imputaciones');
    const b = await readBody(req);
    const imps = b.auto ? proponer(store.data, { ...f, excluirFactura: id }).imputaciones : b.imputaciones;
    validar(store.data, f, imps);
    aplicar(store.data, id, imps, { auto: Boolean(b.auto), nuevoId: () => store.newId() });
    store.save();
    return estado();
  }],
  // Raw file body; the original name goes in the X-Nombre header (URI-encoded)
  ['PUT', new RegExp(`^/api/comprobantes/${ID}/adjunto$`), async (req, [id]) => {
    const c = comp(id);
    const buf = await readRaw(req, MAX_ADJUNTO);
    if (!buf.length) throw bad('El archivo está vacío');
    const tipo = tipoArchivo(buf, String(req.headers['content-type'] || '').split(';')[0].trim());
    if (!tipo) throw bad('Solo se aceptan PDF o imágenes (JPG, PNG, WEBP, HEIC)');
    let nombre = '';
    try {
      nombre = decodeURIComponent(String(req.headers['x-nombre'] || '')).slice(0, 150);
    } catch { /* keep it empty */ }
    store.writeAdjunto(id, buf);
    c.adjunto = { nombre, tipo, tamano: buf.length, subido: new Date().toISOString() };
    store.save();
    return estado();
  }],
  ['DELETE', new RegExp(`^/api/comprobantes/${ID}/adjunto$`), (req, [id]) => {
    const c = comp(id);
    store.deleteAdjunto(id);
    c.adjunto = null;
    store.save();
    return estado();
  }],
  ['POST', /^\/api\/importar$/, async (req) => {
    const { texto, alumno } = await readBody(req);
    const r = importar(store, texto, { alumno: String(alumno || '') });
    store.save();
    return { importado: r, ...estado() };
  }],
  // Replaces all the data with a .zip made by GET /api/backup (raw body)
  ['POST', /^\/api\/backup$/, async (req) => {
    const r = restoreBackup(store, await readRaw(req, MAX_BACKUP), { version: VERSION });
    console.log(`Backup restaurado: ${r.comprobantes} comprobantes, ${r.adjuntos} adjuntos`);
    return { restaurado: r, ...estado() };
  }],
];

function serveFile(res, file, type, extra = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, { error: 'No encontrado' });
    res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'X-Content-Type-Options': 'nosniff', ...extra });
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
        'Content-Disposition': `attachment; filename="educacion-backup-${hoy()}.zip"`,
        'Cache-Control': 'no-store',
      });
      return res.end(zip);
    }
    // /adjuntos/<id> downloads the file; ?ver=1 opens it in the browser
    const adj = new RegExp(`^/adjuntos/${ID}$`).exec(url.pathname);
    if (adj && req.method === 'GET') {
      const c = comp(adj[1]);
      if (!c.adjunto) throw bad('El comprobante no tiene archivo adjunto', 404);
      const nombre = nombreArchivo(c);
      const modo = url.searchParams.get('ver') ? 'inline' : 'attachment';
      return serveFile(res, store.adjuntoPath(c.id), c.adjunto.tipo, {
        'Content-Disposition': `${modo}; filename="${nombre}"; filename*=UTF-8''${encodeURIComponent(nombre)}`,
        'Cache-Control': 'no-store',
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
    if (!err.status) console.error(err);
    send(res, err.status || 500, { error: err.message });
  }
});

server.listen(PORT, () => {
  const n = Object.keys(store.data.comprobantes).length;
  console.log(`Gastos de Educación escuchando en el puerto ${PORT} (${n} comprobantes)`);
});

for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => process.exit(0)));
