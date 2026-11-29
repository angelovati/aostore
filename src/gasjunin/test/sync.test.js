const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { syncOnce } = require('../lib/sync');
const { collectCis, isGasCis } = require('../lib/junin');

const texto = fs.readFileSync(path.join(__dirname, 'fixtures', 'factura-5to-2026.txt'), 'utf8');
const quiet = { error() {}, log() {} };

function row(nro, { emision, saldo = '$ 0,00', estado = 'Abonado', tipo = '' } = {}) {
  return {
    cis: '80100000000', numero_comprobante: nro, numero_factura: 'B-0024-0', tipoFactura: tipo,
    fecha_emision: emision, fecha_vencimiento: emision, fecha_pago: saldo === '$ 0,00' ? emision : '',
    importe_final: '$ 208.575,48', saldo, factura_estado_label: estado, downKey: `key-${nro}`,
  };
}

function fakeClient(filas, calls = []) {
  return {
    async login(u, p) { calls.push(['login', u, p]); if (p !== 'ok') throw Object.assign(new Error('Usuario o contraseña incorrectos'), { auth: true }); return 'Bearer x'; },
    async gasServices() { return ['80100000000']; },
    async invoices() { return filas(); },
    async pdfServiceToken() { return 'svc'; },
    async invoicePdf(key) { calls.push(['pdf', key]); return Buffer.from('%PDF-fake'); },
  };
}

function tmpStore() {
  return new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'gasjunin-')));
}

test('detecta facturas nuevas desde la fecha configurada, baja el PDF y lee el consumo', async () => {
  const store = tmpStore();
  const calls = [];
  const filas = () => [
    row('0001-05606379', { emision: '2026-11-18', saldo: '$ 208.575,48', estado: 'Pendiente' }),
    row('0001-05591724', { emision: '2026-10-27' }),
    row('0001-04000000', { emision: '2026-05-20' }),
    row('0099-00122451', { emision: '2026-07-19', tipo: 'T', saldo: '$ 3.423,08', estado: 'Pendiente' }),
  ];
  const r = await syncOnce({ store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(filas, calls), extract: async () => texto, log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.nuevas.sort(), ['0001-05591724', '0001-05606379']);
  assert.deepEqual(r.pdfsDescargados, ['0001-05606379', '0001-05591724']);
  const f = store.data.facturas['0001-05606379'];
  assert.equal(f.saldo, 208575.48);
  assert.equal(f.consumo.precioM3, 363.88);
  assert.equal(f.downKey, undefined);
  assert.ok(store.hasPdf('0001-05606379'));

  // Second run: nothing new, nothing downloaded again
  const r2 = await syncOnce({ store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(filas, calls), extract: async () => texto, log: quiet });
  assert.deepEqual(r2.nuevas, []);
  assert.deepEqual(r2.pdfsDescargados, []);
});

test('un pago marcado a mano se confirma cuando el sitio lo muestra abonado', async () => {
  const store = tmpStore();
  let pagada = false;
  const filas = () => [row('0001-05606379', pagada
    ? { emision: '2026-11-18' }
    : { emision: '2026-11-18', saldo: '$ 208.575,48', estado: 'Pendiente' })];
  const opts = { store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(filas), extract: async () => texto, log: quiet };
  await syncOnce(opts);
  store.data.facturas['0001-05606379'].pagoProvisorio = { fecha: '2026-11-30', marcado: '2026-11-30T10:00:00Z' };
  let r = await syncOnce(opts);
  assert.deepEqual(r.pagosConfirmados, []);
  pagada = true;
  r = await syncOnce(opts);
  assert.deepEqual(r.pagosConfirmados, ['0001-05606379']);
  assert.ok(store.data.facturas['0001-05606379'].pagoProvisorio.confirmado);
  assert.equal(store.data.facturas['0001-05606379'].saldo, 0);
});

test('sin credenciales o con credenciales malas registra el error sin romper', async () => {
  const store = tmpStore();
  let r = await syncOnce({ store, usuario: '', clave: '', desde: '2026-06-01', client: fakeClient(() => []), log: quiet });
  assert.equal(r.ok, false);
  assert.equal(r.errorCredenciales, true);
  r = await syncOnce({ store, usuario: 'a@b.c', clave: 'mala', desde: '2026-06-01', client: fakeClient(() => []), log: quiet });
  assert.equal(r.ok, false);
  assert.match(r.error, /incorrectos/);
  assert.equal(store.data.sync.historial.length, 2);
});

test('reconoce los servicios de gas por el CIS', () => {
  const resp = { gas: [{ cis: '80100012345' }], agua: [{ cis: '80400011111' }] };
  assert.deepEqual([...collectCis(resp)].filter(isGasCis), ['80100012345']);
});
