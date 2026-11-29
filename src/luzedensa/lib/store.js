// Small JSON database kept in DATA_DIR/db.json, plus the bill PDFs in DATA_DIR/pdfs.
const fs = require('node:fs');
const path = require('node:path');

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.pdfDir = path.join(dir, 'pdfs');
    fs.mkdirSync(this.pdfDir, { recursive: true });
    this.data = this.read();
  }

  read() {
    const empty = { facturas: {}, sync: { ultima: null, ultimaExitosa: null, historial: [] } };
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { ...empty, ...data, sync: { ...empty.sync, ...(data.sync || {}) } };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        const backup = `${this.file}.corrupto-${Date.now()}`;
        fs.copyFileSync(this.file, backup);
        console.error(`db.json ilegible, se guardó una copia en ${backup}: ${err.message}`);
      }
      return empty;
    }
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  pdfPath(nro) {
    return path.join(this.pdfDir, `${nro}.pdf`);
  }

  hasPdf(nro) {
    return fs.existsSync(this.pdfPath(nro));
  }

  writePdf(nro, buffer) {
    fs.writeFileSync(this.pdfPath(nro), buffer);
  }
}

module.exports = { Store };
