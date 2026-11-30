const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Store } = require('../lib/store');
const { crear, editar, borrar, importar, parseImporte, parseFecha } = require('../lib/comprobantes');
const { resumen, proponer } = require('../lib/conciliar');

const tmpStore = () => new Store(fs.mkdtempSync(path.join(os.tmpdir(), 'educacion-')));

// The spreadsheet that started the app (receipt numbers and references are made up)
const PLANILLA = [
  'Fecha\tComprobante\tNúmero\tImporte\tReferencia adicional\tObservación',
  '19/12/25\tRecibo\t100000000001\t(100.000)\tREF1\tNo tengo factura',
  '9/3/26\tRecibo\t100000000002\t(100.000)\tREF2\tNo tengo factura',
  '13/4/26\tRecibo\t100000000003\t(106.000)\tREF3\t',
  '13/5/26\tRecibo\t100000000004\t(110.000)\tREF4\t',
  '19/5/26\tFactura\t00001-00003790\t116.000\tCUOTA MAYO\t',
  '11/6/26\tRecibo\t100000000005\t(110.000)\tREF5\t',
  '11/7/26\tRecibo\t100000000006\t(165.000)\tREF6\t',
  '12/8/26\tRecibo\t100000000007\t(110.000)\tREF7\t',
  '3/9/26\tFactura\t00001-00004061\t385.000\tCUOTA JUNIO - JULIO - ADICIONAL Y AGOSTO\t',
  '9/9/26\tRecibo\t100000000008\t(110.000)\tREF8\t',
  '10/9/26\tRecibo\t100000000009\t(5.000)\tREF9\t',
  '15/10/26\tRecibo\t100000000010\t(115.000)\tREF10\t',
  '26/10/26\tFactura\t00001-00004197\t230.000\tCUOTA DE SEPTIEMBRE Y OCTUBRE\t',
  '16/11/26\tRecibo\t100000000011\t(119.000)\tREF11\tNo tengo factura',
].join('\n');

const porNumero = (r, n) => r.comprobantes.find((c) => c.numero === n);
const imputados = (c) => Object.fromEntries(c.imputaciones.map((i) => [i.numero, i.monto / 100]));

test('importes y fechas en formato argentino', () => {
  assert.equal(parseImporte('(100.000)'), 10000000);
  assert.equal(parseImporte('116.000'), 11600000);
  assert.equal(parseImporte('$ 1.234,56'), 123456);
  assert.equal(parseImporte('1234.5'), 123450);
  assert.equal(parseImporte('abc'), null);
  assert.equal(parseFecha('19/12/25'), '2025-12-19');
  assert.equal(parseFecha('9/3/2026'), '2026-03-09');
  assert.equal(parseFecha('31/2/26'), null);
});

test('la planilla se concilia igual que a mano', () => {
  const s = tmpStore();
  const r0 = importar(s, PLANILLA);
  assert.deepEqual(r0, { recibos: 11, facturas: 3, repetidos: 0, errores: [] });
  const r = resumen(s.data, { hoy: '2026-11-30' });

  // invoice for one whole receipt and part of an earlier one
  assert.deepEqual(imputados(porNumero(r, '00001-00003790')), { 100000000004: 110000, 100000000003: 6000 });
  // invoices for whole receipts
  assert.deepEqual(imputados(porNumero(r, '00001-00004061')), { 100000000007: 110000, 100000000006: 165000, 100000000005: 110000 });
  assert.deepEqual(imputados(porNumero(r, '00001-00004197')), { 100000000010: 115000, 100000000009: 5000, 100000000008: 110000 });
  for (const n of ['00001-00003790', '00001-00004061', '00001-00004197']) assert.equal(porNumero(r, n).estado, 'conciliada');

  // receipts still waiting for an invoice
  assert.equal(porNumero(r, '100000000003').estado, 'parcial');
  assert.equal(porNumero(r, '100000000003').pendiente, 10000000);
  for (const n of ['100000000001', '100000000002', '100000000011']) assert.equal(porNumero(r, n).estado, 'sin-factura');
  assert.equal(r.totales.sinFacturar, (100000 + 100000 + 100000 + 119000) * 100);
  assert.equal(r.totales.recibosSinFacturar, 4);
  assert.equal(r.totales.facturasIncompletas, 0);

  // importing the same rows again adds nothing
  assert.equal(importar(s, PLANILLA).repetidos, 14);
});

test('una factura nueva propone los recibos y deja aviso si faltan', () => {
  const s = tmpStore();
  importar(s, PLANILLA);
  const p = proponer(s.data, { fecha: '2026-11-25', importe: 11900000 });
  assert.equal(p.exacto, true);
  assert.equal(p.imputaciones.length, 1);
  assert.equal(s.data.comprobantes[p.imputaciones[0].recibo].numero, '100000000011');

  // an invoice bigger than every receipt left: all of them, and the rest is missing
  const { comp } = crear(s, { tipo: 'factura', fecha: '2026-11-28', numero: 'X-1', importe: '500.000' });
  const r = resumen(s.data, { hoy: '2026-11-30' });
  const f = porNumero(r, 'X-1');
  assert.equal(f.estado, 'incompleta');
  assert.equal(f.pendiente, (500000 - 419000) * 100);
  assert.equal(r.totales.sinFacturar, 0);

  // deleting the invoice frees the receipts again
  borrar(s, comp.id);
  assert.equal(resumen(s.data, { hoy: '2026-11-30' }).totales.sinFacturar, 41900000);
});

test('imputaciones a mano: valida saldos y totales', () => {
  const s = tmpStore();
  const { comp: r1 } = crear(s, { tipo: 'recibo', fecha: '2026-01-10', numero: 'R1', importe: '100.000' });
  const { comp: r2 } = crear(s, { tipo: 'recibo', fecha: '2026-02-10', numero: 'R2', importe: '50.000' });
  assert.throws(() => crear(s, { tipo: 'factura', fecha: '2026-02-20', numero: 'F1', importe: '120.000', imputaciones: [{ recibo: r2.id, monto: 6000000 }] }), /saldo suficiente/);
  assert.throws(() => crear(s, { tipo: 'factura', fecha: '2026-02-20', numero: 'F1', importe: '120.000', imputaciones: [{ recibo: r1.id, monto: 10000000 }, { recibo: r2.id, monto: 5000000 }] }), /supera/);
  const { comp: f } = crear(s, { tipo: 'factura', fecha: '2026-02-20', numero: 'F1', importe: '120.000', imputaciones: [{ recibo: r1.id, monto: 7000000 }, { recibo: r2.id, monto: 5000000 }] });
  assert.equal(porNumero(resumen(s.data, { hoy: '2026-03-01' }), 'F1').estado, 'conciliada');
  assert.throws(() => crear(s, { tipo: 'recibo', fecha: '2026-03-01', numero: 'R1', importe: '1' }), /Ya existe/);
  // a receipt cannot drop below what is already assigned
  assert.throws(() => editar(s, r2.id, { importe: 4000000 }), /imputado/);
  editar(s, f.id, { referencia: 'CUOTA' });
  assert.equal(s.data.comprobantes[f.id].referencia, 'CUOTA');
});

test('con dos alumnos, cada factura usa sus recibos o los compartidos', () => {
  const s = tmpStore();
  const { comp: ra } = crear(s, { tipo: 'recibo', fecha: '2027-03-10', numero: 'RA', importe: '120.000', alumno: 'Alumna A' });
  const { comp: rb } = crear(s, { tipo: 'recibo', fecha: '2027-03-11', numero: 'RB', importe: '120.000', alumno: 'Alumno B' });
  // one transfer for both children
  const { comp: rc } = crear(s, { tipo: 'recibo', fecha: '2027-04-10', numero: 'RC', importe: '240.000' });

  crear(s, { tipo: 'factura', fecha: '2027-03-20', numero: 'FA-1', importe: '120.000', alumno: 'Alumna A' });
  crear(s, { tipo: 'factura', fecha: '2027-03-20', numero: 'FB-1', importe: '120.000', alumno: 'Alumno B' });
  crear(s, { tipo: 'factura', fecha: '2027-04-20', numero: 'FA-2', importe: '120.000', alumno: 'Alumna A' });
  crear(s, { tipo: 'factura', fecha: '2027-04-20', numero: 'FB-2', importe: '120.000', alumno: 'Alumno B' });
  const r = resumen(s.data, { hoy: '2027-05-01' });
  assert.deepEqual(r.alumnos, ['Alumna A', 'Alumno B']);
  assert.deepEqual(imputados(porNumero(r, 'FA-1')), { RA: 120000 });
  assert.deepEqual(imputados(porNumero(r, 'FB-1')), { RB: 120000 });
  // the shared receipt is split between the two April invoices
  assert.deepEqual(imputados(porNumero(r, 'FA-2')), { RC: 120000 });
  assert.deepEqual(imputados(porNumero(r, 'FB-2')), { RC: 120000 });
  assert.equal(porNumero(r, 'RC').estado, 'facturado');

  // a receipt of one child cannot pay the other's invoice
  borrar(s, porNumero(r, 'FB-1').id);
  assert.throws(() => crear(s, { tipo: 'factura', fecha: '2027-03-20', numero: 'FB-1', importe: '120.000', alumno: 'Alumno B', imputaciones: [{ recibo: ra.id, monto: 1 }] }), /es de Alumna A/);
  assert.throws(() => editar(s, ra.id, { alumno: 'Alumno B' }), /imputado/);
  assert.ok(rb && rc);
});
