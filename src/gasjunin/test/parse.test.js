const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseBill, missingFields, arNum } = require('../lib/parse');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('lee consumo y precio de una factura del 5to bimestre', () => {
  const c = parseBill(fixture('factura-5to-2026.txt'));
  assert.deepEqual(missingFields(c), []);
  assert.equal(c.periodo, '5to./2026');
  assert.equal(c.periodoClave, '2026/05');
  assert.equal(c.m3Facturados, 593.45);
  assert.equal(c.precioM3, 363.88);
  assert.equal(c.importeConsumo, 215942.77);
  assert.equal(c.cargoFijo, 30995.46);
  assert.equal(c.subsidioZonaFria, -123469.11);
  assert.equal(c.totalVinculados, 166373.67);
  assert.equal(c.totalNoVinculados, 42201.81);
  assert.equal(c.medidor, '1234567');
  assert.equal(c.lecturaAnterior, 18671);
  assert.equal(c.lecturaActual, 19754);
  assert.equal(c.lecturaTipo, 'real');
  assert.equal(c.lecturaAnteriorFecha, '2026-08-15');
  assert.equal(c.lecturaActualFecha, '2026-10-14');
  assert.equal(c.volumenRegistrado, 1083);
  assert.equal(c.consumoTotalM3, 1111.59);
  assert.equal(c.consumo9300M3, 1186.89);
  assert.equal(c.poderCalorifico, 9930);
  assert.equal(c.vencimiento, '2026-12-03');
  assert.equal(c.proximoVencimiento, '2027-01-04');
  assert.equal(c.interesesMora, true);
  assert.equal(c.tarifaSocial, true);
  assert.equal(c.categoria, 'R_4');
  assert.equal(c.historial['2026/04'], 1640.6);
});

test('el consumo corregido se trunca como en la factura', () => {
  const c = parseBill(fixture('factura-4to-2026.txt'));
  assert.deepEqual(missingFields(c), []);
  assert.equal(c.periodo, '4to./2026');
  assert.equal(c.volumenRegistrado, 1497);
  assert.equal(c.consumoTotalM3, 1536.51);
  assert.equal(c.consumo9300M3, 1640.6);
  assert.equal(c.m3Facturados, 820.3);
  assert.equal(c.precioM3, 285.491833);
  assert.equal(c.interesesMora, false);
  assert.equal(c.categoria, 'R_3_4');
});

test('un texto que no es una factura no inventa datos', () => {
  const c = parseBill('hola\nmundo');
  assert.deepEqual(missingFields(c), ['m3Facturados', 'precioM3', 'periodo', 'lecturaActual', 'consumoTotalM3']);
});

test('arNum entiende importes argentinos', () => {
  assert.equal(arNum('$ 208.575,48'), 208575.48);
  assert.equal(arNum('-123.469,11'), -123469.11);
  assert.equal(arNum('$ 0,00'), 0);
  assert.equal(arNum('-'), null);
});
