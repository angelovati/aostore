const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { syncOnce, normalize } = require('../lib/sync');
const edensa = require('../lib/edensa');

const texto = fs.readFileSync(path.join(__dirname, 'fixtures', 'factura-2026-12.txt'), 'utf8');
const quiet = { error() {}, log() {} };

// One bill as the Oficina Virtual lists it
function bill(nro, { emision, saldo = 0, status = 'COBRADA', downloadable = true } = {}) {
  return {
    external_id: nro, document_number: 'B-0100-72810107', document_type: 'FACTURA DE ENERGIA ', status,
    period: emision.slice(0, 4) + emision.slice(5, 7), issued_on: `${emision}T00:00:00.000-03:00`,
    first_expiration_on: '2026-12-28T00:00:00.000-03:00', second_expiration_on: '2027-01-04T00:00:00.000-03:00',
    period_started_on: '2026-10-13T00:00:00.000-03:00', period_ended_on: '2026-11-10T00:00:00.000-03:00',
    amount: 136969.51, surcharge_amount: 137834.37, balance: saldo, consumption: 304, downloadable,
  };
}

function fakeClient(lista, calls = []) {
  return {
    async login(u, p) { calls.push(['login']); if (p !== 'ok') throw Object.assign(new Error('Usuario no registrado.'), { auth: true }); return 'tok'; },
    async accounts() { return [{ id: 7, client_number: '150000001', address: 'CALLE FALSA 123  ', rate: 'T1RM-  Residencial N3 (SEF)' }]; },
    async bills(token, id) { calls.push(['bills', id]); return lista(); },
    async billPdf(token, cis, nro) { calls.push(['pdf', cis, nro]); return Buffer.from('%PDF-fake'); },
  };
}

function tmpStore() {
  return new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'luzedensa-')));
}

test('normaliza una factura de la API', () => {
  const g = normalize(bill('0001-34642577', { emision: '2026-11-10', saldo: 137834.37, status: 'IMPAGA' }), '150000001');
  assert.equal(g.nro, '0001-34642577');
  assert.equal(g.cis, '150000001');
  assert.equal(g.periodo, '2026-11');
  assert.equal(g.emision, '2026-11-10');
  assert.equal(g.vencimiento, '2026-12-28');
  assert.equal(g.importe, 136969.51);
  assert.equal(g.saldo, 137834.37);
  assert.equal(g.estadoSitio, 'Pendiente');
  assert.equal(g.kwhGrilla, 304);
  assert.equal(g.tipo, 'FACTURA DE ENERGIA');
});

test('detecta facturas nuevas desde la fecha configurada, baja el PDF y lee el consumo', async () => {
  const store = tmpStore();
  const calls = [];
  const lista = () => [
    bill('0001-34642577', { emision: '2026-11-10', saldo: 137834.37, status: 'IMPAGA' }),
    bill('0001-34642576', { emision: '2026-10-13' }),
    bill('0001-30000000', { emision: '2026-05-20' }),
    bill('0001-34642578', { emision: '2026-11-20', downloadable: false, saldo: 1, status: 'IMPAGA' }),
  ];
  const r = await syncOnce({ store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(lista, calls), extract: async () => texto, log: quiet });
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(r.nuevas.sort(), ['0001-34642576', '0001-34642577', '0001-34642578']);
  assert.deepEqual(r.pdfsDescargados, ['0001-34642577', '0001-34642576']);
  assert.ok(calls.some((c) => c[0] === 'bills' && c[1] === 7));
  assert.ok(calls.some((c) => c[0] === 'pdf' && c[1] === '150000001'));
  const f = store.data.facturas['0001-34642577'];
  assert.equal(f.saldo, 137834.37);
  assert.equal(f.consumo.precioKwh, 249.103191);
  assert.deepEqual(f.camposFaltantes, []);
  assert.equal(store.data.suministros['150000001'].tarifa, 'T1RM- Residencial N3 (SEF)');
  assert.ok(store.hasPdf('0001-34642577'));

  const r2 = await syncOnce({ store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(lista, calls), extract: async () => texto, log: quiet });
  assert.deepEqual(r2.nuevas, []);
  assert.deepEqual(r2.pdfsDescargados, []);
});

test('un pago marcado a mano se confirma cuando el sitio la muestra cobrada', async () => {
  const store = tmpStore();
  let cobrada = false;
  const lista = () => [cobrada
    ? bill('0001-34642577', { emision: '2026-11-10' })
    : bill('0001-34642577', { emision: '2026-11-10', saldo: 137834.37, status: 'IMPAGA' })];
  const opts = { store, usuario: 'a@b.c', clave: 'ok', desde: '2026-06-01', client: fakeClient(lista), extract: async () => texto, log: quiet, now: () => new Date('2026-12-02T12:00:00Z') };
  await syncOnce(opts);
  store.data.facturas['0001-34642577'].pagoProvisorio = { fecha: '2026-12-01', marcado: '2026-12-01T10:00:00Z' };
  let r = await syncOnce(opts);
  assert.deepEqual(r.pagosConfirmados, []);
  cobrada = true;
  r = await syncOnce(opts);
  assert.deepEqual(r.pagosConfirmados, ['0001-34642577']);
  const f = store.data.facturas['0001-34642577'];
  assert.ok(f.pagoProvisorio.confirmado);
  assert.equal(f.saldo, 0);
  assert.equal(f.estadoSitio, 'Abonado');
  assert.equal(f.fechaPagoDetectada, '2026-12-02');
});

test('sin credenciales o con credenciales malas registra el error sin romper', async () => {
  const store = tmpStore();
  let r = await syncOnce({ store, usuario: '', clave: '', desde: '2026-06-01', client: fakeClient(() => []), log: quiet });
  assert.equal(r.ok, false);
  assert.equal(r.errorCredenciales, true);
  r = await syncOnce({ store, usuario: 'a@b.c', clave: 'mala', desde: '2026-06-01', client: fakeClient(() => []), log: quiet });
  assert.equal(r.ok, false);
  assert.equal(r.errorCredenciales, true);
  assert.equal(store.data.sync.historial.length, 2);
});

test('el cliente espera los trabajos asíncronos de la API', async () => {
  const pedidos = [];
  let vueltas = 0;
  const fetchImpl = async (url, init) => {
    pedidos.push([url, init.headers.Authorization, init.headers['Utility-ID']]);
    const json = (status, body) => ({ ok: status < 400, status, text: async () => JSON.stringify(body) });
    if (url.includes('/bills/async')) return json(202, { job_id: 'j1', url: 'https://utilitygo-api-2.widergy.com/async_request/jobs?id=j1' });
    if (url.includes('async_request/jobs')) return ++vueltas < 2 ? json(202, {}) : json(200, { bills: [{ external_id: '0001-1' }] });
    if (url.includes('printed_bill')) return json(200, { base64: Buffer.from('%PDF-1.4 x').toString('base64'), type: 'pdf', error: '' });
    if (url.includes('users/sessions')) return init.body.includes('"mala"') ? json(401, { errors: [{ message: 'Usuario no registrado.' }] }) : json(200, { access_token: 'tok' });
    return json(404, {});
  };
  const wait = async () => {};
  assert.equal(await edensa.login('a@b.c', 'ok', { fetchImpl }), 'tok');
  await assert.rejects(edensa.login('a@b.c', 'mala', { fetchImpl }), (e) => e.auth && /no registrado/.test(e.message));
  const bills = await edensa.bills('tok', 7, { fetchImpl, wait });
  assert.deepEqual(bills, [{ external_id: '0001-1' }]);
  assert.equal(vueltas, 2);
  assert.ok(pedidos.every(([, , u]) => u === '10'));
  assert.ok(pedidos.filter(([u]) => u.includes('bills')).every(([, a]) => a === 'tok'));
  const pdf = await edensa.billPdf('tok', '150000001', '0001-1', { fetchImpl, wait });
  assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
});
