// JSON files kept in DATA_DIR: db.json (the user's data) and indicadores.json (a cache of
// public series that can always be downloaded again, so it is left out of backups).
const fs = require('node:fs');
const path = require('node:path');

function emptyData() {
  return {
    version: 1,
    monedas: [
      { codigo: 'ARS', nombre: 'Peso argentino', simbolo: '$', cotizacion: 'base' },
      { codigo: 'USD', nombre: 'Dólar estadounidense', simbolo: 'US$', cotizacion: 'dolar' },
    ],
    categorias: [
      { id: 'sueldo', nombre: 'Sueldo', color: '#2a78d6' },
      { id: 'aguinaldo', nombre: 'Aguinaldo', color: '#7a5cd6' },
      { id: 'bonos', nombre: 'Bonos y premios', color: '#eb6834' },
      { id: 'extras', nombre: 'Trabajos extra', color: '#1a9e75' },
      { id: 'otros', nombre: 'Otros', color: '#8f8e86' },
    ],
    cuentas: [{ id: 'cuenta-sueldo', nombre: 'Cuenta sueldo', tipo: 'banco', moneda: 'ARS' }],
    ingresos: [],
  };
}

function emptyIndicadores() {
  return { dolar: {}, ipc: [], ipcIndec: [], inflacion: [], cer: [], uva: [], fuentes: {}, actualizado: null };
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') {
      const copy = `${file}.corrupto-${Date.now()}`;
      fs.copyFileSync(file, copy);
      console.error(`${path.basename(file)} ilegible, se guardó una copia en ${copy}: ${err.message}`);
    }
    return fallback();
  }
}

function writeJson(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.indFile = path.join(dir, 'indicadores.json');
    fs.mkdirSync(dir, { recursive: true });
    this.data = this.read();
    this.indicadores = { ...emptyIndicadores(), ...readJson(this.indFile, emptyIndicadores) };
  }

  read() {
    const data = readJson(this.file, emptyData);
    const base = emptyData();
    for (const k of ['monedas', 'categorias', 'cuentas', 'ingresos']) {
      if (!Array.isArray(data[k])) data[k] = k === 'ingresos' ? [] : base[k];
    }
    return data;
  }

  save() {
    writeJson(this.file, this.data);
  }

  saveIndicadores() {
    writeJson(this.indFile, this.indicadores);
  }
}

module.exports = { Store, emptyData };
