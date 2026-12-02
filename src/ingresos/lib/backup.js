// Backup of the user's data (db.json) as a .zip, and restore from such a file.
// The indicators cache is left out: it is downloaded again from the public sources.
const fs = require('node:fs');
const path = require('node:path');
const { createZip, readZip, ZipError } = require('./zip');

const KEEP_SAFETY_COPIES = 3;

function createBackup(store, { version, now = new Date() } = {}) {
  const manifest = {
    app: 'aostore-ingresos',
    version,
    creado: now.toISOString(),
    ingresos: store.data.ingresos.length,
  };
  return createZip([
    { name: 'backup.json', data: Buffer.from(JSON.stringify(manifest, null, 2)) },
    { name: 'db.json', data: Buffer.from(JSON.stringify(store.data, null, 2)) },
  ], now);
}

// Checks the file before touching anything; the current data is kept in
// DATA_DIR/respaldos as a safety copy before being replaced.
function restoreBackup(store, buffer, { version } = {}) {
  const bad = (msg) => Object.assign(new Error(msg), { status: 400 });
  let entries;
  try {
    entries = readZip(buffer);
  } catch (err) {
    throw bad(err instanceof ZipError ? err.message : 'No se pudo leer el .zip');
  }
  const dbEntry = entries.find((e) => e.name === 'db.json');
  if (!dbEntry) throw bad('El .zip no es un backup de Ingresos (falta db.json)');
  let data;
  try {
    data = JSON.parse(dbEntry.data.toString('utf8'));
  } catch {
    throw bad('El db.json del backup está dañado');
  }
  if (!data || !Array.isArray(data.ingresos) || !Array.isArray(data.categorias) || !Array.isArray(data.monedas)) {
    throw bad('El db.json del backup no tiene ingresos, categorías y monedas');
  }

  const safetyDir = path.join(store.dir, 'respaldos');
  fs.mkdirSync(safetyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(path.join(safetyDir, `antes-de-restaurar-${stamp}.zip`), createBackup(store, { version }));
  const old = fs.readdirSync(safetyDir).filter((f) => f.startsWith('antes-de-restaurar-')).sort();
  old.slice(0, Math.max(0, old.length - KEEP_SAFETY_COPIES)).forEach((f) => fs.rmSync(path.join(safetyDir, f)));

  store.data = data;
  store.save();
  store.data = store.read();
  return { ingresos: store.data.ingresos.length };
}

module.exports = { createBackup, restoreBackup };
