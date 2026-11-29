const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parseBill, missingFields, arNum } = require('../lib/parse');
const { layoutLines } = require('../lib/pdftext');

const fixture = (name) => fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8');

test('lee consumo, precio y lecturas de una factura con excedente', () => {
  const c = parseBill(fixture('factura-2026-12.txt'));
  assert.deepEqual(missingFields(c), []);
  assert.equal(c.unidad, 'kWh');
  assert.equal(c.comprobante, '0001-34642577');
  assert.equal(c.numeroFactura, 'B-0100-72810107');
  assert.equal(c.periodo, '2026-12');
  assert.equal(c.categoria, 'T1RM- Residencial N3 (SEF)');
  assert.equal(c.segmento, 'N3');
  assert.equal(c.medidor, '500000001');
  assert.equal(c.lecturaAnterior, 22735);
  assert.equal(c.lecturaActual, 23039);
  assert.equal(c.lecturaAnteriorFecha, '2026-10-13');
  assert.equal(c.lecturaActualFecha, '2026-11-10');
  assert.equal(c.lecturaTipo, 'real');
  assert.equal(c.dias, 28);
  assert.equal(c.factorMultiplicacion, 1);
  assert.equal(c.consumoTotalKwh, 304);
  assert.equal(c.kwhFacturados, 304);
  // Only the charged blocks count, not the "(CS)" reference lines
  assert.deepEqual(c.tramos.map((t) => [t.concepto, t.kwh, t.precio]), [
    ['Energía Activa', 140, 249.1032],
    ['Excedente Energía Activa', 164, 249.1032],
  ]);
  assert.equal(c.importeConsumo, 75727.37);
  assert.equal(c.precioKwh, 249.103191);
  assert.equal(c.subsidio, -11720.44);
  assert.equal(c.precioKwhNeto, 210.549112);
  assert.equal(c.cargoFijo, 10997.62);
  assert.equal(c.cargoTransicion, 4153.79);
  assert.equal(c.totalVinculados, 79158.34);
  assert.equal(c.impuestos, 57811.17);
  assert.equal(c.totalAPagar, 136969.51);
  assert.equal(c.vencimiento, '2026-12-28');
  assert.equal(c.segundoVencimiento, '2027-01-04');
  assert.equal(c.proximoVencimiento, '2027-01-25');
  assert.equal(c.gastoDiario, 2704.55);
  assert.equal(c.interesesMora, false);
  assert.equal(c.tarifaSocial, true);
  assert.equal(c.controlSubtotales, true);
});

test('detecta intereses por mora, cargos varios y dos tramos de precio', () => {
  const c = parseBill(fixture('factura-2026-07.txt'));
  assert.deepEqual(missingFields(c), []);
  assert.equal(c.periodo, '2026-07');
  assert.equal(c.lecturaAnterior, 21220);
  assert.equal(c.lecturaActual, 21480);
  assert.equal(c.dias, 27);
  assert.equal(c.kwhFacturados, 260);
  assert.equal(c.importeConsumo, 59680.1);
  assert.equal(c.precioKwh, 229.538846);
  assert.equal(c.interesesMora, true);
  assert.equal(c.importeInteresesMora, 567);
  assert.equal(c.cargosVarios, 382.17);
  assert.equal(c.totalAPagar, 88686.01);
  assert.equal(c.controlSubtotales, true);
});

test('avisa si los subtotales no suman el total', () => {
  const t = fixture('factura-2026-12.txt').replace('SUBTOTAL IMPUESTOS | 57.811,17', 'SUBTOTAL IMPUESTOS | 57.000,00');
  const c = parseBill(t);
  assert.equal(c.controlSubtotales, false);
  assert.deepEqual(missingFields(c), ['controlSubtotales']);
});

test('un texto que no es una factura no inventa datos', () => {
  const c = parseBill('hola\nmundo');
  assert.deepEqual(missingFields(c), ['kwhFacturados', 'precioKwh', 'periodo', 'lecturaActual', 'consumoTotalKwh', 'totalAPagar']);
});

test('arma las líneas por posición en la página', () => {
  const run = (str, x, y, width) => ({ str, transform: [1, 0, 0, 1, x, y], width });
  const lines = layoutLines([
    run('Cargo Fijo', 300, 434, 40), run('10.009,06', 500, 434.5, 30),
    run('501145376', 20, 428, 30), run('EA', 60, 428, 8), run('21220', 80, 428, 20),
    run('Liquidacion', 10, 800, 40), run('de Servicios', 50, 800, 40),
  ]);
  assert.deepEqual(lines, ['Liquidacionde Servicios', 'Cargo Fijo | 10.009,06', '501145376 | EA | 21220']);
});

test('arNum entiende importes argentinos', () => {
  assert.equal(arNum('$ 136.969,51'), 136969.51);
  assert.equal(arNum('-11.720,44'), -11720.44);
  assert.equal(arNum(140379.38), 140379.38);
  assert.equal(arNum('-'), null);
});
