const test = require('node:test');
const assert = require('node:assert/strict');
const { emptyData } = require('../lib/store');
const m = require('../lib/model');

test('parseMonto entiende formatos argentinos y anglosajones', () => {
  assert.equal(m.parseMonto('1.234.567,89'), 1234567.89);
  assert.equal(m.parseMonto('1234,5'), 1234.5);
  assert.equal(m.parseMonto('1,234.50'), 1234.5);
  assert.equal(m.parseMonto('$ 1.500.000'), 1500000);
  assert.equal(m.parseMonto('1500.25'), 1500.25);
  assert.equal(m.parseMonto('abc'), null);
});

test('alta, edición y baja de un ingreso', () => {
  const d = emptyData();
  const i = m.upsertIngreso(d, { fecha: '2026-12-01', periodo: '2026-11', categoria: 'sueldo', cuenta: 'cuenta-sueldo', monto: '1.500.000,50' });
  assert.equal(i.moneda, 'ARS');
  assert.equal(i.monto, 1500000.5);
  assert.equal(i.tipoCambio, null);
  m.upsertIngreso(d, { ...i, monto: 2000000 }, i.id);
  assert.equal(d.ingresos[0].monto, 2000000);
  m.deleteIngreso(d, i.id);
  assert.equal(d.ingresos.length, 0);
});

test('el mes al que corresponde sale de la fecha si no se indica', () => {
  const d = emptyData();
  const i = m.upsertIngreso(d, { fecha: '2026-07-15', categoria: 'aguinaldo', moneda: 'USD', monto: 1000 });
  assert.equal(i.periodo, '2026-07');
});

test('valida lo que llega', () => {
  const d = emptyData();
  assert.throws(() => m.upsertIngreso(d, { fecha: '2026-13-01', categoria: 'sueldo', monto: 1 }), /fecha/);
  assert.throws(() => m.upsertIngreso(d, { fecha: '2026-12-01', categoria: 'nada', monto: 1 }), /Categoría inexistente/);
  assert.throws(() => m.upsertIngreso(d, { fecha: '2026-12-01', categoria: 'sueldo', monto: -5 }), /mayor que cero/);
  m.upsertMoneda(d, { codigo: 'eur', nombre: 'Euro', simbolo: '€' });
  assert.throws(() => m.upsertIngreso(d, { fecha: '2026-12-01', categoria: 'sueldo', moneda: 'EUR', monto: 10 }), /tipo de cambio/);
  const e = m.upsertIngreso(d, { fecha: '2026-12-01', categoria: 'sueldo', moneda: 'EUR', monto: 10, tipoCambio: '1.800' });
  assert.equal(e.tipoCambio, 1800);
});

test('no deja borrar lo que está en uso ni el peso y el dólar', () => {
  const d = emptyData();
  m.upsertIngreso(d, { fecha: '2026-12-01', categoria: 'sueldo', cuenta: 'cuenta-sueldo', monto: 1 });
  assert.throws(() => m.deleteCategoria(d, 'sueldo'), /tiene 1 ingresos/);
  assert.throws(() => m.deleteCuenta(d, 'cuenta-sueldo'), /tiene 1 ingresos/);
  assert.throws(() => m.deleteMoneda(d, 'USD'), /no se pueden borrar/);
  m.deleteCategoria(d, 'otros');
  assert.ok(!d.categorias.some((c) => c.id === 'otros'));
  assert.throws(() => m.upsertCategoria(d, { nombre: 'sueldo' }), /Ya hay/);
});

test('CSV: exporta e importa lo mismo, creando categorías y cuentas', () => {
  const a = emptyData();
  m.upsertIngreso(a, { fecha: '2026-11-01', periodo: '2026-10', categoria: 'sueldo', cuenta: 'cuenta-sueldo', monto: 1234567.89, nota: 'con; punto y coma' });
  m.upsertIngreso(a, { fecha: '2026-11-05', categoria: 'extras', moneda: 'USD', monto: 500, tipoCambio: 1450.5 });
  const csv = m.exportCsv(a);
  const b = emptyData();
  b.categorias = b.categorias.filter((c) => c.id !== 'extras');
  b.cuentas = [];
  const r = m.importCsv(b, csv);
  assert.equal(r.importados, 2);
  assert.equal(r.creadas, 2); // "Trabajos extra" and "Cuenta sueldo"
  const s = b.ingresos.find((i) => i.periodo === '2026-10');
  assert.equal(s.monto, 1234567.89);
  assert.equal(s.nota, 'con; punto y coma');
  assert.equal(b.ingresos.find((i) => i.moneda === 'USD').tipoCambio, 1450.5);
});

test('CSV: fechas dd/mm/aaaa, comas, y nada se importa si hay errores', () => {
  const d = emptyData();
  const r = m.importCsv(d, 'Fecha,Periodo,Categoria,Monto\n01/12/2026,11/2026,Sueldo,"1500000"\n');
  assert.equal(r.importados, 1);
  assert.equal(d.ingresos[0].fecha, '2026-12-01');
  assert.equal(d.ingresos[0].periodo, '2026-11');
  assert.throws(() => m.importCsv(d, 'fecha;categoria;monto\n2026-12-01;Sueldo;100\nmal;Sueldo;100\n'), /Fila 3/);
  assert.equal(d.ingresos.length, 1);
  assert.throws(() => m.importCsv(d, 'fecha;monto\n2026-12-01;1\n'), /columna "categoria"/);
});
