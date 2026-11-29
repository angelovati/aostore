// Backup of everything the app keeps (db.json and the bill PDFs) as one .zip,
// and restore from such a file.
const fs = require('node:fs');
const path = require('node:path');
const { createZip, readZip, ZipError } = require('./zip');

const PDF_NAME = /^pdfs\/(\d{4}-\d{8})\.pdf$/;
const KEEP_SAFETY_COPIES = 3;

function createBackup(store, { version, now = new Date() } = {}) {
  const pdfs = fs.readdirSync(store.pdfDir).filter((f) => /^\d{4}-\d{8}\.pdf$/.test(f)).sort();
  const manifest = {
    app: 'aostore-luzedensa',
    version,
    creado: now.toISOString(),
    facturas: Object.keys(store.data.facturas).length,
    pdfs: pdfs.length,
  };
  return createZip([
    { name: 'backup.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
    { name: 'db.json', data: Buffer.from(JSON.stringify(store.data, null, 2)) },
    ...pdfs.map((f) => ({ name: `pdfs/${f}`, data: fs.readFileSync(path.join(store.pdfDir, f)) })),
  ], now);
}

// Checks the whole file before touching anything; the current data is kept in
// DATA_DIR/respaldos as a safety copy before being replaced.
function restoreBackup(store, buffer, { version } = {}) {
  let entries;
  try {
    entries = readZip(buffer);
  } catch (err) {
    throw Object.assign(new Error(err instanceof ZipError ? err.message : 'No se pudo leer el .zip'), { status: 400 });
  }
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  const dbEntry = entries.find((e) => e.name === 'db.json');
  if (!dbEntry) throw bad('El .zip no es un backup de Luz EDENSA (falta db.json)');
  let data;
  try {
    data = JSON.parse(dbEntry.data.toString('utf8'));
  } catch {
    throw bad('El db.json del backup está dañado');
  }
  if (!data || typeof data.facturas !== 'object' || Array.isArray(data.facturas)) {
    throw bad('El db.json del backup no tiene facturas');
  }
  const pdfs = [];
  for (const e of entries) {
    if (e.name === 'db.json' || e.name === 'backup.json') continue;
    const m = PDF_NAME.exec(e.name);
    if (!m) continue; // anything else in the zip is ignored, never written
    if (e.data.subarray(0, 5).toString() !== '%PDF-') throw bad(`${e.name} no es un PDF`);
    pdfs.push({ nro: m[1], data: e.data });
  }

  const safetyDir = path.join(store.dir, 'respaldos');
  fs.mkdirSync(safetyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(safetyDir, `antes-de-restaurar-${stamp}.zip`), createBackup(store, { version }));
  const old = fs.readdirSync(safetyDir).filter((f) => f.startsWith('antes-de-restaurar-')).sort();
  old.slice(0, Math.max(0, old.length - KEEP_SAFETY_COPIES)).forEach((f) => fs.rmSync(path.join(safetyDir, f)));

  for (const f of fs.readdirSync(store.pdfDir)) {
    if (f.endsWith('.pdf')) fs.rmSync(path.join(store.pdfDir, f));
  }
  for (const p of pdfs) store.writePdf(p.nro, p.data);
  store.data = data;
  store.save();
  store.data = store.read();
  return { facturas: Object.keys(store.data.facturas).length, pdfs: pdfs.length };
}

module.exports = { createBackup, restoreBackup };
