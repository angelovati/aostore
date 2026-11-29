const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Fuentes } = require('../lib/fuentes');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gasvsluz-'));
const respuesta = (status, body) => ({ ok: status < 400, status, json: async () => body });

test('lee las dos apps y guarda una copia', async () => {
  const dir = tmp();
  const pedidos = [];
  const fetchImpl = async (url) => {
    pedidos.push(url);
    return respuesta(200, { facturas: [{ nro: url.includes('gas') ? 'g' : 'l' }], sync: { ultimaExitosa: '2026-11-29T11:00:00Z' } });
  };
  const f = new Fuentes({ dir, urls: { gas: 'http://gas:3000/', luz: 'http://luz:3000' }, fetchImpl });
  const d = await f.actualizar();
  assert.deepEqual(pedidos.sort(), ['http://gas:3000/api/estado', 'http://luz:3000/api/estado']);
  assert.equal(d.gas.ok, true);
  assert.equal(d.luz.facturas[0].nro, 'l');
  assert.equal(d.gas.ultimaRevision, '2026-11-29T11:00:00Z');
  assert.ok(fs.existsSync(path.join(dir, 'fuentes.json')));
  // A new instance starts from the saved copy
  assert.equal(new Fuentes({ dir, urls: { gas: 'x', luz: 'y' }, fetchImpl }).data.gas.facturas[0].nro, 'g');
});

test('si una app no responde conserva los últimos datos y avisa el error', async () => {
  const dir = tmp();
  let caida = false;
  const fetchImpl = async (url) => {
    if (caida && url.includes('luz')) throw new Error('connect ECONNREFUSED');
    return respuesta(200, { facturas: [{ nro: '1' }] });
  };
  const f = new Fuentes({ dir, urls: { gas: 'http://gas', luz: 'http://luz' }, fetchImpl });
  await f.actualizar();
  caida = true;
  const d = await f.actualizar();
  assert.equal(d.gas.ok, true);
  assert.equal(d.luz.ok, false);
  assert.match(d.luz.error, /ECONNREFUSED/);
  assert.equal(d.luz.facturas.length, 1);
});

test('rechaza una respuesta que no trae facturas', async () => {
  const f = new Fuentes({ dir: tmp(), urls: { gas: 'http://gas', luz: 'http://luz' }, fetchImpl: async () => respuesta(200, { hola: 1 }) });
  const d = await f.actualizar();
  assert.equal(d.gas.ok, false);
  assert.match(d.gas.error, /no trae facturas/);
});

test('sabe cuándo hay que volver a leer', async () => {
  let ahora = new Date('2026-11-29T12:00:00Z');
  const f = new Fuentes({ dir: tmp(), urls: { gas: 'http://gas', luz: 'http://luz' }, fetchImpl: async () => respuesta(200, { facturas: [] }), now: () => ahora });
  assert.equal(f.vencido(600000), true);
  await f.actualizar();
  assert.equal(f.vencido(600000), false);
  ahora = new Date('2026-11-29T12:11:00Z');
  assert.equal(f.vencido(600000), true);
});
