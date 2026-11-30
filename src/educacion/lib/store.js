// Small JSON database kept in DATA_DIR/db.json, plus the attached files in DATA_DIR/adjuntos.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ID = /^[a-z0-9]{12}$/;

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'db.json');
    this.adjDir = path.join(dir, 'adjuntos');
    fs.mkdirSync(this.adjDir, { recursive: true });
    this.data = this.read();
  }

  static empty() {
    return { comprobantes: {}, imputaciones: [] };
  }

  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return { ...Store.empty(), ...data };
    } catch (err) {
      if (err.code !== 'ENOENT') {
        const backup = `${this.file}.corrupto-${Date.now()}`;
        fs.copyFileSync(this.file, backup);
        console.error(`db.json ilegible, se guardó una copia en ${backup}: ${err.message}`);
      }
      return Store.empty();
    }
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  newId() {
    let id;
    do id = crypto.randomBytes(9).toString('base64url').toLowerCase().replace(/[^a-z0-9]/g, '').padEnd(12, '0').slice(0, 12);
    while (this.data.comprobantes[id] || this.data.imputaciones.some((i) => i.id === id));
    return id;
  }

  adjuntoPath(id) {
    if (!ID.test(id)) throw Object.assign(new Error('Id inválido'), { status: 400 });
    return path.join(this.adjDir, id);
  }

  writeAdjunto(id, buffer) {
    const file = this.adjuntoPath(id);
    fs.writeFileSync(`${file}.tmp`, buffer);
    fs.renameSync(`${file}.tmp`, file);
  }

  deleteAdjunto(id) {
    fs.rmSync(this.adjuntoPath(id), { force: true });
  }
}

module.exports = { Store, ID };
