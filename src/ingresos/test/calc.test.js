const test = require('node:test');
const assert = require('node:assert/strict');
const { emptyData } = require('../lib/store');
const { upsertIngreso, upsertMoneda } = require('../lib/model');
const { panel, onOrBefore, mesesEntre } = require('../lib/calc');

const IND = {
  dolar: {
    oficial: [['2026-01-01', 900, 1000], ['2026-02-01', 1080, 1100], ['2026-03-01', 1180, 1200]],
    blue: [['2026-01-01', 1200, 1250]],
  },
  ipc: [['2026-01', 100], ['2026-02', 110]],
  cer: [['2026-01-31', 50], ['2026-02-28', 52], ['2026-03-31', 55]],
  uva: [['2026-01-31', 1000], ['2026-02-28', 1050], ['2026-03-31', 1200], ['2026-04-30', 1300]],
};

function datos() {
  const d = emptyData();
  upsertIngreso(d, { fecha: '2026-02-01', periodo: '2026-01', categoria: 'sueldo', monto: 1000000 });
  upsertIngreso(d, { fecha: '2026-03-01', periodo: '2026-02', categoria: 'sueldo', monto: 1100000 });
  upsertIngreso(d, { fecha: '2026-03-02', periodo: '2026-02', categoria: 'extras', moneda: 'USD', monto: 100 });
  upsertIngreso(d, { fecha: '2026-04-01', periodo: '2026-03', categoria: 'sueldo', monto: 1320000 });
  return d;
}

test('onOrBefore y mesesEntre', () => {
  assert.equal(onOrBefore(IND.dolar.oficial, '2026-02-15')[0], '2026-02-01');
  assert.equal(onOrBefore(IND.dolar.oficial, '2025-12-31'), null);
  assert.deepEqual(mesesEntre('2025-11', '2026-02'), ['2025-11', '2025-12', '2026-01', '2026-02']);
});

test('suma por mes al que corresponde y convierte con el dólar del día del cobro', () => {
  const p = panel(datos(), IND, { hoy: '2026-04-10' });
  assert.deepEqual(p.meses.map((m) => m.mes), ['2026-01', '2026-02', '2026-03']);
  const [ene, feb, mar] = p.meses;
  assert.equal(ene.ars, 1000000);
  assert.equal(ene.usd, 909.09); // paid 2026-02-01: selling quote 1100
  assert.equal(feb.ars, 1100000 + 100 * 1180); // the dollars at the buying quote of 2026-03-01
  assert.equal(feb.porCategoria.extras, 118000);
  assert.equal(mar.dolar, 1200);
});

test('índices base 100, ajuste por IPC y poder de compra', () => {
  const p = panel(datos(), IND, { hoy: '2026-04-10', categorias: ['sueldo'] });
  const [ene, feb, mar] = p.meses;
  assert.equal(p.base, '2026-01');
  assert.equal(p.ipcUltimo, '2026-02');
  assert.equal(ene.indice.ingreso, 100);
  assert.equal(feb.indice.ingreso, 110);
  assert.equal(feb.indice.ipc, 110);
  assert.equal(feb.poder.ipc, 100); // kept the pace of inflation
  assert.equal(ene.real, 1100000); // at February prices
  assert.equal(mar.ipcEstimado, true);
  assert.equal(mar.real, 1320000);
  assert.equal(mar.indice.cer, 110);
  assert.equal(mar.poder.cer, 120);
  assert.equal(mar.indice.uva, 120);
  assert.equal(mar.poder.uva, 110);
});

test('filtro de meses, otra cotización y monedas con tipo de cambio manual', () => {
  const d = datos();
  upsertMoneda(d, { codigo: 'EUR', nombre: 'Euro', simbolo: '€' });
  upsertIngreso(d, { fecha: '2026-04-01', periodo: '2026-03', categoria: 'otros', moneda: 'EUR', monto: 10, tipoCambio: 1500 });
  const p = panel(d, IND, { hoy: '2026-04-10', meses: 2, casa: 'blue' });
  assert.equal(p.casa, 'blue');
  assert.deepEqual(p.meses.map((m) => m.mes), ['2026-02', '2026-03']);
  const mar = p.meses[1];
  assert.equal(mar.ars, 1320000 + 15000);
  assert.equal(mar.usd, Math.round(((1320000 + 15000) / 1250) * 100) / 100);
  // Unknown quote falls back to the official one
  assert.equal(panel(d, IND, { casa: 'cripto' }).casa, 'oficial');
});

test('rango personalizado desde/hasta, aunque no llegue a hoy', () => {
  const p = panel(datos(), IND, { hoy: '2026-04-10', desde: '2026-01', hasta: '2026-02', meses: 24 });
  assert.deepEqual([p.desde, p.hasta], ['2026-01', '2026-02']);
  assert.deepEqual(p.meses.map((m) => m.mes), ['2026-01', '2026-02']);
  // Swapped ends are put in order
  assert.deepEqual(panel(datos(), IND, { desde: '2026-03', hasta: '2026-02' }).meses.map((m) => m.mes), ['2026-02', '2026-03']);
});

test('sin ingresos ni indicadores no se rompe', () => {
  const p = panel(emptyData(), { dolar: {}, ipc: [], cer: [] }, { hoy: '2026-04-10' });
  assert.equal(p.base, null);
  assert.equal(p.meses.length, 1);
  assert.equal(p.meses[0].indice.ingreso, null);
});
