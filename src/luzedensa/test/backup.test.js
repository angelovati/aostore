const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { createBackup, restoreBackup } = require('../lib/backup');
const { createZip, readZip } = require('../lib/zip');

function tmpStore() {
  return new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'luzedensa-bk-')));
}

const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(5000, 'x')]);

test('zip: lo que se escribe se lee igual', () => {
  const files = [
    { name: 'a.txt', data: Buffer.from('hola mundo '.repeat(100)) },
    { name: 'b/ñandú.bin', data: Buffer.from([0, 1, 2, 3, 255]) },
  ];
  const back = readZip(createZip(files));
  assert.deepEqual(back.map((f) => f.name), ['a.txt', 'b/ñandú.bin']);
  assert.ok(back[0].data.equals(files[0].data));
  assert.ok(back[1].data.equals(files[1].data));
});

test('zip: detecta archivos dañados', () => {
  const zip = createZip([{ name: 'a.txt', data: Buffer.from('hola mundo '.repeat(100)) }]);
  zip[40] ^= 0xff;
  assert.throws(() => readZip(zip));
  assert.throws(() => readZip(Buffer.from('no es un zip')), /no es un \.zip/);
});

test('backup y restauración llevan facturas, pagos marcados y PDFs a otra instalación', () => {
  const a = tmpStore();
  a.data.facturas['0001-34642577'] = { nro: '0001-34642577', saldo: 100, pagoProvisorio: { fecha: '2026-11-30' } };
  a.save();
  a.writePdf('0001-34642577', PDF);
  const zip = createBackup(a, { version: 'test' });

  const b = tmpStore();
  b.data.facturas['0001-00000001'] = { nro: '0001-00000001' };
  b.save();
  b.writePdf('0001-00000001', PDF);
  const r = restoreBackup(b, zip, { version: 'test' });
  assert.deepEqual(r, { facturas: 1, pdfs: 1 });
  assert.deepEqual(Object.keys(b.data.facturas), ['0001-34642577']);
  assert.equal(b.data.facturas['0001-34642577'].pagoProvisorio.fecha, '2026-11-30');
  assert.ok(b.hasPdf('0001-34642577'));
  assert.ok(!b.hasPdf('0001-00000001'));
  // The replaced data was kept as a safety copy
  const copias = fs.readdirSync(path.join(b.dir, 'respaldos'));
  assert.equal(copias.length, 1);
  const anterior = readZip(fs.readFileSync(path.join(b.dir, 'respaldos', copias[0])));
  assert.ok(anterior.some((e) => e.name === 'pdfs/0001-00000001.pdf'));
});

test('un zip ajeno o con nombres peligrosos no toca los datos', () => {
  const s = tmpStore();
  s.data.facturas['0001-34642577'] = { nro: '0001-34642577' };
  s.save();
  assert.throws(() => restoreBackup(s, createZip([{ name: 'otra.txt', data: Buffer.from('x') }])), /falta db\.json/);
  assert.throws(() => restoreBackup(s, createZip([{ name: 'db.json', data: Buffer.from('{roto') }])), /dañado/);
  assert.throws(() => restoreBackup(s, createZip([
    { name: 'db.json', data: Buffer.from('{"facturas":{}}') },
    { name: 'pdfs/0001-34642577.pdf', data: Buffer.from('no soy un pdf') },
  ])), /no es un PDF/);
  assert.deepEqual(Object.keys(s.data.facturas), ['0001-34642577']);

  // Entries outside db.json and pdfs/<comprobante>.pdf are ignored, never written
  restoreBackup(s, createZip([
    { name: 'db.json', data: Buffer.from('{"facturas":{}}') },
    { name: '../../escape.txt', data: Buffer.from('x') },
    { name: 'pdfs/../../server.js', data: PDF },
  ]));
  assert.ok(!fs.existsSync(path.join(s.dir, '..', 'escape.txt')));
  assert.deepEqual(fs.readdirSync(s.pdfDir), []);
});
