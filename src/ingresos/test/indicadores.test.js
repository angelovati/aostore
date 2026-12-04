const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const ind = require('../lib/indicadores');

test('parseDolar ordena, deduplica y descarta filas inválidas', () => {
  const r = ind.parseDolar([
    { casa: 'oficial', compra: 1580, venta: 1630, fecha: '2026-12-01' },
    { casa: 'oficial', compra: 1575, venta: 1625, fecha: '2026-11-30' },
    { casa: 'oficial', compra: null, venta: null, fecha: '2026-11-29' },
    { casa: 'oficial', compra: 1595, venta: 1645, fecha: '2026-12-01' },
  ]);
  assert.deepEqual(r, [['2026-11-30', 1575, 1625], ['2026-12-01', 1595, 1645]]);
  assert.throws(() => ind.parseDolar({}), /inesperada/);
});

test('combineIpc extiende la serie oficial hacia atrás y adelante con la inflación mensual', () => {
  const niveles = [['2016-12', 100], ['2017-01', 101.6]];
  const inf = [['2016-11', 2], ['2016-12', 1.5], ['2017-01', 1.6], ['2017-02', 2.1]];
  const r = new Map(ind.combineIpc(niveles, inf));
  assert.equal(r.get('2016-12'), 100);
  assert.ok(Math.abs(r.get('2016-11') - 100 / 1.015) < 1e-4);
  assert.ok(Math.abs(r.get('2016-10') - 100 / 1.015 / 1.02) < 1e-4);
  assert.ok(Math.abs(r.get('2017-02') - 101.6 * 1.021) < 1e-4);
  // Without the official series it chains the rates
  const solo = ind.combineIpc(null, [['2020-01', 10], ['2020-02', 10]]);
  assert.deepEqual(solo.map((x) => x[0]), ['2019-12', '2020-01', '2020-02']);
  assert.ok(Math.abs(solo[2][1] - 121) < 1e-6);
});

test('parseIpcSerie, parseInflacion y parseCer', () => {
  assert.deepEqual(ind.parseIpcSerie({ data: [['2026-10-01', 12785.9], ['2026-09-01', 12514.1]] }), [['2026-09', 12514.1], ['2026-10', 12785.9]]);
  assert.deepEqual(ind.parseInflacion([{ fecha: '2026-10-31', valor: 2.2 }]), [['2026-10', 2.2]]);
  const cer = ind.parseCer([
    { results: [{ idVariable: 30, detalle: [{ fecha: '2026-12-02', valor: 880 }, { fecha: '2026-12-01', valor: 879 }] }] },
    { results: [{ idVariable: 30, detalle: [{ fecha: '2026-11-30', valor: 878 }] }] },
  ]);
  assert.deepEqual(cer.map((x) => x[0]), ['2026-11-30', '2026-12-01', '2026-12-02']);
});

function fakeFetch(fail = new Set()) {
  return async (url) => {
    const ok = (body) => ({ ok: true, status: 200, json: async () => body });
    if ([...fail].some((f) => url.includes(f))) return { ok: false, status: 503, json: async () => ({}) };
    if (url.includes('/dolares/')) return ok([{ compra: 1500, venta: 1550, fecha: '2026-11-30' }]);
    if (url.includes('datos.gob.ar')) return ok({ data: [['2026-09-01', 200], ['2026-10-01', 204]] });
    if (url.includes('/inflacion')) return ok([{ fecha: '2026-10-31', valor: 2 }, { fecha: '2026-11-30', valor: 3 }]);
    if (url.includes('bcra')) {
      const offset = Number(new URL(url).searchParams.get('offset'));
      const det = offset === 0 ? [{ fecha: '2026-11-30', valor: 870 }] : [{ fecha: '2002-02-01', valor: 1 }];
      return ok({ metadata: { resultset: { count: 3001 } }, results: [{ detalle: det }] });
    }
    throw new Error(`URL inesperada ${url}`);
  };
}

test('actualizar baja todo, pagina el CER y guarda el estado de cada fuente', async () => {
  const store = new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'ingresos-ind-')));
  const f = await ind.actualizar(store, { fetch: fakeFetch() });
  assert.ok(Object.values(f).every((s) => s.ok));
  assert.deepEqual(Object.keys(store.indicadores.dolar).sort(), ['blue', 'bolsa', 'oficial']);
  assert.equal(store.indicadores.cer.length, 2);
  assert.equal(store.indicadores.uva.length, 2);
  assert.ok(f.uva.ok);
  assert.deepEqual(store.indicadores.ipc.at(-1), ['2026-11', 210.12]);
  assert.ok(fs.existsSync(store.indFile));

  // A failing source keeps its previous copy and reports the error
  const f2 = await ind.actualizar(store, { fetch: fakeFetch(new Set(['bcra', 'datos.gob.ar'])) });
  assert.equal(f2.cer.ok, false);
  assert.equal(f2.uva.ok, false);
  assert.equal(store.indicadores.uva.length, 2);
  assert.match(f2.cer.error, /503/);
  assert.equal(store.indicadores.cer.length, 2);
  assert.deepEqual(store.indicadores.ipc.at(-1), ['2026-11', 210.12]);
});
