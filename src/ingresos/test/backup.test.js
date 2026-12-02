const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { upsertIngreso } = require('../lib/model');
const { createBackup, restoreBackup } = require('../lib/backup');
const { createZip } = require('../lib/zip');

const tmpStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ingresos-bk-')));

test('backup y restauración llevan los datos a otra instalación', () => {
  const a = tmpStore();
  upsertIngreso(a.data, { fecha: '2026-12-01', periodo: '2026-11', categoria: 'sueldo', monto: 1500000 });
  a.save();
  const b = tmpStore();
  const r = restoreBackup(b, createBackup(a, { version: 'test' }), { version: 'test' });
  assert.equal(r.ingresos, 1);
  assert.equal(new Store(b.dir).data.ingresos[0].monto, 1500000);
  assert.equal(fs.readdirSync(path.join(b.dir, 'respaldos')).length, 1);
});

test('rechaza archivos que no son un backup sin tocar nada', () => {
  const s = tmpStore();
  upsertIngreso(s.data, { fecha: '2026-12-01', categoria: 'sueldo', monto: 1 });
  s.save();
  assert.throws(() => restoreBackup(s, Buffer.from('hola')), /zip/);
  assert.throws(() => restoreBackup(s, createZip([{ name: 'x.txt', data: Buffer.from('x') }])), /falta db.json/);
  assert.throws(() => restoreBackup(s, createZip([{ name: 'db.json', data: Buffer.from('{"ingresos":1}') }])), /no tiene/);
  assert.equal(s.data.ingresos.length, 1);
});
