const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { crear } = require('../lib/comprobantes');
const { createBackup, restoreBackup } = require('../lib/backup');

const tmpStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'educacion-bk-')));
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(3000, 'x')]);

test('backup con adjuntos: se restaura igual y guarda copia de seguridad', () => {
  const a = tmpStore();
  const { comp } = crear(a, { tipo: 'recibo', fecha: '2026-03-01', numero: 'R1', importe: '100.000', alumno: 'Alumna A' });
  a.writeAdjunto(comp.id, PDF);
  a.data.comprobantes[comp.id].adjunto = { nombre: 'r1.pdf', tipo: 'application/pdf', tamano: PDF.length };
  crear(a, { tipo: 'factura', fecha: '2026-03-05', numero: 'F1', importe: '100.000', alumno: 'Alumna A' });
  a.save();
  const zip = createBackup(a, { version: 'test' });

  const b = tmpStore();
  crear(b, { tipo: 'recibo', fecha: '2026-01-01', numero: 'OTRO', importe: '1' });
  b.save();
  const r = restoreBackup(b, zip, { version: 'test' });
  assert.deepEqual(r, { comprobantes: 2, adjuntos: 1 });
  assert.deepEqual(b.data, a.data);
  assert.ok(fs.readFileSync(b.adjuntoPath(comp.id)).equals(PDF));
  assert.equal(fs.readdirSync(path.join(b.dir, 'respaldos')).length, 1);
  assert.throws(() => restoreBackup(b, Buffer.from('no es un zip')), /zip|ZIP|leer/);
});
