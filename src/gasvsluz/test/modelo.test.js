const test = require('node:test');
const assert = require('node:assert/strict');
const { serieMensual, extrasSobreBase, periodosGas, periodosLuz, historialGas, diasPorMes, KWH_POR_M3 } = require('../lib/modelo');

// Two gas bills (cuotas) of one two-month period, as Gas Junín serves them
function cuotaGas(nro, { clave = '2026/04', desde = '2026-06-16', hasta = '2026-08-15', m3 = 1640.6, importe = 165644.87, historial } = {}) {
  return {
    nro, importe,
    consumo: {
      periodoClave: clave, lecturaAnteriorFecha: desde, lecturaActualFecha: hasta, lecturaTipo: 'real',
      consumo9300M3: m3, importeConsumo: 234188.95 / 2, subsidioZonaFria: -116137.16 / 2, historial,
    },
  };
}

function facturaLuz(nro, { desde, hasta, kwh, importe }) {
  return { nro, importe, consumo: { periodo: hasta.slice(0, 7), lecturaAnteriorFecha: desde, lecturaActualFecha: hasta, consumoTotalKwh: kwh, importeConsumo: kwh * 200, subsidio: -kwh * 50 } };
}

test('reparte los días de una lectura entre los meses que cubre', () => {
  assert.deepEqual(diasPorMes('2026-06-16', '2026-08-15'), { '2026-06': 15, '2026-07': 31, '2026-08': 14 });
  assert.deepEqual(diasPorMes('2026-07-01', '2026-07-01'), {});
});

test('un m³ de gas a 9300 kcal son 10,8 kWh', () => {
  assert.equal(Number(KWH_POR_M3.toFixed(4)), 10.8159);
});

test('el gas junta las dos cuotas del bimestre y estima si falta la segunda', () => {
  const [p] = periodosGas([cuotaGas('0001-1'), cuotaGas('0001-2')]);
  assert.equal(p.pesos, 331289.74);
  assert.equal(p.estimado, false);
  assert.equal(p.m3, 1640.6);
  const [q] = periodosGas([cuotaGas('0001-1')]);
  assert.equal(q.pesos, 331289.74);
  assert.equal(q.estimado, true);
  assert.equal(Math.round(q.pesosEnergia), Math.round(234188.95 - 116137.16));
});

test('el historial de la factura de gas agrega bimestres sin importe y sin huecos', () => {
  const h = historialGas([cuotaGas('0001-1', { historial: { '2026/01': 36.97, '2026/02': 60.78, '2026/04': 1640.6 } })], new Set(['2026/04']));
  assert.deepEqual(h.map((p) => [p.clave, p.desde, p.hasta, p.pesos]), [
    ['2026/01', '2025-12-16', '2026-02-16', null],
    ['2026/02', '2026-02-16', '2026-04-16', null],
  ]);
});

test('la luz usa las fechas de lectura del PDF o, sin PDF, las de la grilla', () => {
  const [a, b] = periodosLuz([
    facturaLuz('0001-9', { desde: '2026-06-17', hasta: '2026-07-14', kwh: 261, importe: 89854.9 }),
    { nro: '0001-8', importe: 1000, periodoDesde: '2026-07-14', periodoHasta: '2026-08-14', kwhGrilla: 340 },
  ]);
  assert.equal(a.kwh, 261);
  assert.equal(a.pesosEnergia, 261 * 150);
  assert.equal(b.kwh, 340);
  assert.equal(b.pesosEnergia, null);
});

test('arma la serie mensual y marca qué meses se pueden comparar', () => {
  const gas = [cuotaGas('0001-1'), cuotaGas('0001-2')]; // 2026-06-16 to 2026-08-15
  const luz = [
    facturaLuz('0001-a', { desde: '2026-06-01', hasta: '2026-07-01', kwh: 300, importe: 90000 }),
    facturaLuz('0001-b', { desde: '2026-07-01', hasta: '2026-08-01', kwh: 310, importe: 93000 }),
  ];
  const { meses } = serieMensual(gas, luz);
  const jul = meses.find((m) => m.mes === '2026-07');
  const jun = meses.find((m) => m.mes === '2026-06');
  const ago = meses.find((m) => m.mes === '2026-08');
  // July: 31 of the 60 days of the gas reading
  assert.equal(jul.gas.m3, Number((1640.6 * 31 / 60).toFixed(1)));
  assert.equal(jul.gas.kwh, Number((1640.6 * 31 / 60 * KWH_POR_M3).toFixed(1)));
  assert.equal(jul.gas.pesos, Number((331289.74 * 31 / 60).toFixed(2)));
  assert.equal(jul.luz.kwh, 310);
  assert.equal(jul.luz.pesos, 93000);
  assert.equal(jul.comparable, true);
  assert.equal(jun.gas.completo, false); // gas reading starts on the 16th
  assert.equal(jun.comparable, false);
  assert.equal(ago.luz.dias, 0);
  assert.equal(ago.luz.kwh, null);
  assert.equal(ago.comparable, false);
});

test('el extra sobre la base es lo que cada energía suma por encima de su mes más bajo', () => {
  const m = (mes, g, l) => ({ mes, comparable: true, gas: { pesos: g }, luz: { pesos: l } });
  const r = extrasSobreBase([m('2026-01', 20, 90), m('2026-07', 120, 40), m('2026-04', 30, 45)], 'pesos');
  assert.deepEqual(r.base, { gas: 20, luz: 40 });
  assert.deepEqual(r.meses, [
    { mes: '2026-01', gas: 0, luz: 50 },
    { mes: '2026-07', gas: 100, luz: 0 },
    { mes: '2026-04', gas: 10, luz: 5 },
  ]);
});

test('sin datos no inventa meses', () => {
  assert.deepEqual(serieMensual(undefined, []).meses, []);
});
