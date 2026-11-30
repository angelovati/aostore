// Backup of everything the app keeps (db.json and the attached files) as one .zip,
// and restore from such a file.
const fs = require('node:fs');
const path = require('node:path');
const { createZip, readZip, ZipError } = require('./zip');
const { ID } = require('./store');

const ADJ_NAME = /^adjuntos\/([a-z0-9]{12})$/;
const KEEP_SAFETY_COPIES = 3;

function createBackup(store, { version, now = new Date() } = {}) {
  const adjuntos = fs.readdirSync(store.adjDir).filter((f) => ID.test(f)).sort();
  const manifest = {
    app: 'aostore-educacion',
    version,
    creado: now.toISOString(),
    comprobantes: Object.keys(store.data.comprobantes).length,
    adjuntos: adjuntos.length,
  };
  return createZip([
    { name: 'backup.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
    { name: 'db.json', data: Buffer.from(JSON.stringify(store.data, null, 2)) },
    ...adjuntos.map((f) => ({ name: `adjuntos/${f}`, data: fs.readFileSync(path.join(store.adjDir, f)) })),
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
  if (!dbEntry) throw bad('El .zip no es un backup de Gastos de Educación (falta db.json)');
  let data;
  try {
    data = JSON.parse(dbEntry.data.toString('utf8'));
  } catch {
    throw bad('El db.json del backup está dañado');
  }
  if (!data || typeof data.comprobantes !== 'object' || Array.isArray(data.comprobantes) || !Array.isArray(data.imputaciones)) {
    throw bad('El db.json del backup no tiene comprobantes');
  }
  const adjuntos = [];
  for (const e of entries) {
    const m = ADJ_NAME.exec(e.name);
    if (m) adjuntos.push({ id: m[1], data: e.data }); // anything else in the zip is ignored
  }

  const safetyDir = path.join(store.dir, 'respaldos');
  fs.mkdirSync(safetyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(safetyDir, `antes-de-restaurar-${stamp}.zip`), createBackup(store, { version }));
  const old = fs.readdirSync(safetyDir).filter((f) => f.startsWith('antes-de-restaurar-')).sort();
  old.slice(0, Math.max(0, old.length - KEEP_SAFETY_COPIES)).forEach((f) => fs.rmSync(path.join(safetyDir, f)));

  for (const f of fs.readdirSync(store.adjDir)) fs.rmSync(path.join(store.adjDir, f), { force: true });
  for (const a of adjuntos) store.writeAdjunto(a.id, a.data);
  store.data = data;
  store.save();
  store.data = store.read();
  return { comprobantes: Object.keys(store.data.comprobantes).length, adjuntos: adjuntos.length };
}

module.exports = { createBackup, restoreBackup };
