// Reads the bills from the Gas Junín and Luz EDENSA apps (their /api/estado) and keeps the
// last good copy of each in DATA_DIR/fuentes.json, so the charts still work while one of the
// apps is stopped or restarting.
const fs = require('node:fs');
const path = require('node:path');

const TIMEOUT = 15000;

class Fuentes {
  constructor({ dir, urls, fetchImpl = fetch, now = () => new Date() }) {
    this.file = path.join(dir, 'fuentes.json');
    this.urls = urls; // { gas: 'http://…', luz: 'http://…' }
    this.fetchImpl = fetchImpl;
    this.now = now;
    fs.mkdirSync(dir, { recursive: true });
    this.data = this.read();
  }

  read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  save() {
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2));
    fs.renameSync(tmp, this.file);
  }

  async leer(nombre) {
    const url = `${this.urls[nombre].replace(/\/+$/, '')}/api/estado`;
    const prev = this.data[nombre] || {};
    const intento = this.now().toISOString();
    try {
      const res = await this.fetchImpl(url, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT) });
      if (!res.ok) throw new Error(`respondió ${res.status}`);
      const json = await res.json();
      if (!json || !Array.isArray(json.facturas)) throw new Error('la respuesta no trae facturas');
      this.data[nombre] = {
        ok: true,
        intento,
        actualizado: intento,
        facturas: json.facturas,
        ultimaRevision: (json.sync && json.sync.ultimaExitosa) || null,
        error: null,
      };
    } catch (err) {
      const motivo = err.name === 'TimeoutError' ? 'no respondió a tiempo' : err.message;
      this.data[nombre] = { ...prev, ok: false, intento, error: `No pude leer ${url}: ${motivo}` };
    }
    return this.data[nombre];
  }

  async actualizar() {
    await Promise.all(Object.keys(this.urls).map((n) => this.leer(n)));
    this.save();
    return this.data;
  }

  // Older than maxAgeMs (or never read): read again
  vencido(maxAgeMs) {
    return Object.keys(this.urls).some((n) => {
      const d = this.data[n];
      return !d || !d.intento || this.now() - new Date(d.intento) > maxAgeMs;
    });
  }
}

module.exports = { Fuentes };
