// Matching between invoices (facturas) and payment receipts (recibos).
// All amounts are integer cents. An "imputación" assigns part (or all) of a receipt
// to an invoice; an invoice is settled when its imputaciones add up to its amount.

const DAY = 864e5;
// A receipt with no student (alumno) is shared: it can pay any student's invoice.
// Otherwise invoices only use receipts of the same student.
const mismoAlumno = (recibo, factura) => !recibo.alumno || !factura.alumno || recibo.alumno === factura.alumno;

// How many receipts are looked at when searching combinations (newest first)
const MAX_CANDIDATOS = 20;
// Receipts dated after the invoice are only used if the earlier ones do not cover it
const DIAS_DESPUES = 31;

const dias = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);

// Amount already assigned per receipt and per invoice
function totales(data, { excluirFactura = null } = {}) {
  const porRecibo = {};
  const porFactura = {};
  for (const imp of data.imputaciones) {
    if (imp.factura === excluirFactura) continue;
    porRecibo[imp.recibo] = (porRecibo[imp.recibo] || 0) + imp.monto;
    porFactura[imp.factura] = (porFactura[imp.factura] || 0) + imp.monto;
  }
  return { porRecibo, porFactura };
}

function recibosConSaldo(data, opts) {
  const { porRecibo } = totales(data, opts);
  return Object.values(data.comprobantes)
    .filter((c) => c.tipo === 'recibo' && (!opts.factura || mismoAlumno(c, opts.factura)))
    .map((r) => ({ id: r.id, fecha: r.fecha, numero: r.numero, saldo: r.importe - (porRecibo[r.id] || 0) }))
    .filter((r) => r.saldo > 0);
}

const porFechaDesc = (a, b) => b.fecha.localeCompare(a.fecha) || b.numero.localeCompare(a.numero);

// Subset of whole receipt balances that adds up exactly to `objetivo`. Among several,
// the one whose oldest receipt is the most recent wins (payments right before the
// invoice), then the one with fewer receipts.
function subconjuntoExacto(cands, objetivo) {
  const lista = cands.slice(0, MAX_CANDIDATOS); // newest first
  // suffix sums let the search stop when the rest cannot reach the target
  const resto = new Array(lista.length + 1).fill(0);
  for (let i = lista.length - 1; i >= 0; i--) resto[i] = resto[i + 1] + lista[i].saldo;
  let mejor = null;
  const elegidos = [];
  const mejorQue = (a, b) => {
    if (!b) return true;
    const minA = a[a.length - 1].fecha;
    const minB = b[b.length - 1].fecha;
    if (minA !== minB) return minA > minB;
    return a.length < b.length;
  };
  let pasos = 0;
  (function buscar(i, suma) {
    if (++pasos > 2e6) return;
    if (suma === objetivo) {
      const sel = elegidos.slice().sort(porFechaDesc);
      if (mejorQue(sel, mejor)) mejor = sel;
      return;
    }
    if (i >= lista.length || suma + resto[i] < objetivo) return;
    // once a subset reaches back to receipt i, older ones cannot make it better
    if (mejor && lista[i].fecha < mejor[mejor.length - 1].fecha) return;
    if (suma + lista[i].saldo <= objetivo) {
      elegidos.push(lista[i]);
      buscar(i + 1, suma + lista[i].saldo);
      elegidos.pop();
    }
    buscar(i + 1, suma);
  })(0, 0);
  return mejor;
}

// Proposed imputaciones for an invoice: [{ recibo, monto }], newest receipt first.
//  1. receipts up to the invoice date whose whole balances add up exactly;
//  2. the same, also with receipts up to DIAS_DESPUES days after it;
//  3. otherwise, the receipts right before the invoice, newest first, taking only
//     the part needed from the last one (a partial imputación).
function proponer(data, { fecha, importe, alumno = '', excluirFactura = null }) {
  const todos = recibosConSaldo(data, { excluirFactura, factura: { alumno } });
  const antes = todos.filter((r) => r.fecha <= fecha).sort(porFechaDesc);
  const despues = todos
    .filter((r) => r.fecha > fecha && dias(fecha, r.fecha) <= DIAS_DESPUES)
    .sort((a, b) => a.fecha.localeCompare(b.fecha));

  const exacto = subconjuntoExacto(antes, importe) || subconjuntoExacto([...despues].reverse().concat(antes), importe);
  if (exacto) {
    return { imputaciones: exacto.map((r) => ({ recibo: r.id, monto: r.saldo })), exacto: true, faltante: 0 };
  }
  const imputaciones = [];
  let falta = importe;
  for (const r of [...antes, ...despues]) {
    if (falta <= 0) break;
    const monto = Math.min(r.saldo, falta);
    imputaciones.push({ recibo: r.id, monto });
    falta -= monto;
  }
  return { imputaciones, exacto: false, faltante: falta };
}

// Checks a set of imputaciones for an invoice against the other invoices' ones
function validar(data, factura, imputaciones) {
  const err = (msg) => Object.assign(new Error(msg), { status: 400 });
  if (!Array.isArray(imputaciones)) throw err('Las imputaciones deben ser una lista');
  const disponibles = Object.fromEntries(
    recibosConSaldo(data, { excluirFactura: factura.id, factura }).map((r) => [r.id, r.saldo]),
  );
  const vistos = new Set();
  let total = 0;
  for (const imp of imputaciones) {
    const r = data.comprobantes[imp.recibo];
    if (!r || r.tipo !== 'recibo') throw err('Uno de los recibos no existe');
    if (!mismoAlumno(r, factura)) throw err(`El recibo ${r.numero} es de ${r.alumno}, no de ${factura.alumno}`);
    if (vistos.has(imp.recibo)) throw err(`El recibo ${r.numero} está repetido`);
    vistos.add(imp.recibo);
    if (!Number.isInteger(imp.monto) || imp.monto <= 0) throw err(`Monto inválido para el recibo ${r.numero}`);
    if (imp.monto > (disponibles[imp.recibo] || 0)) {
      throw err(`El recibo ${r.numero} no tiene saldo suficiente (le quedan ${(disponibles[imp.recibo] || 0) / 100})`);
    }
    total += imp.monto;
  }
  if (total > factura.importe) throw err('Lo imputado supera el importe de la factura');
}

function aplicar(data, facturaId, imputaciones, { auto = false, ahora = new Date().toISOString(), nuevoId }) {
  data.imputaciones = data.imputaciones.filter((i) => i.factura !== facturaId);
  for (const imp of imputaciones) {
    data.imputaciones.push({ id: nuevoId(), factura: facturaId, recibo: imp.recibo, monto: imp.monto, auto, creado: ahora });
  }
}

// Every comprobante with its matching state, plus the warnings and the totals
function resumen(data, { hoy }) {
  const { porRecibo, porFactura } = totales(data);
  const comps = Object.values(data.comprobantes).map((c) => {
    const imps = data.imputaciones
      .filter((i) => (c.tipo === 'factura' ? i.factura === c.id : i.recibo === c.id))
      .map((i) => {
        const otro = data.comprobantes[c.tipo === 'factura' ? i.recibo : i.factura];
        return { id: i.id, con: otro?.id, numero: otro?.numero, fecha: otro?.fecha, importe: otro?.importe, alumno: otro?.alumno || '', monto: i.monto, auto: i.auto };
      })
      .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''));
    const imputado = c.tipo === 'factura' ? porFactura[c.id] || 0 : porRecibo[c.id] || 0;
    const pendiente = c.importe - imputado;
    let estado;
    if (c.tipo === 'recibo') estado = pendiente <= 0 ? 'facturado' : imputado > 0 ? 'parcial' : 'sin-factura';
    else estado = pendiente <= 0 ? 'conciliada' : imputado > 0 ? 'incompleta' : 'sin-recibos';
    return { ...c, imputado, pendiente, estado, diasPendiente: pendiente > 0 ? dias(c.fecha, hoy) : 0, imputaciones: imps };
  });
  comps.sort((a, b) => b.fecha.localeCompare(a.fecha) || (b.creado || '').localeCompare(a.creado || ''));

  const recibos = comps.filter((c) => c.tipo === 'recibo');
  const facturas = comps.filter((c) => c.tipo === 'factura');
  const suma = (l, f) => l.reduce((s, c) => s + f(c), 0);
  const totalesRes = {
    pagado: suma(recibos, (c) => c.importe),
    facturado: suma(facturas, (c) => c.importe),
    sinFacturar: suma(recibos, (c) => Math.max(0, c.pendiente)),
    recibosSinFacturar: recibos.filter((c) => c.pendiente > 0).length,
    facturasIncompletas: facturas.filter((c) => c.pendiente > 0).length,
    faltanteFacturas: suma(facturas, (c) => Math.max(0, c.pendiente)),
    sinAdjunto: comps.filter((c) => !c.adjunto).length,
  };

  const porAnio = {};
  for (const c of comps) {
    const y = c.fecha.slice(0, 4);
    porAnio[y] ||= { anio: y, pagado: 0, facturado: 0 };
    porAnio[y][c.tipo === 'recibo' ? 'pagado' : 'facturado'] += c.importe;
  }
  const porMes = {};
  for (const c of comps) {
    const m = c.fecha.slice(0, 7);
    porMes[m] ||= { mes: m, pagado: 0, facturado: 0 };
    porMes[m][c.tipo === 'recibo' ? 'pagado' : 'facturado'] += c.importe;
  }

  const alumnos = [...new Set(comps.map((c) => c.alumno).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
  return {
    alumnos,
    comprobantes: comps,
    totales: totalesRes,
    porAnio: Object.values(porAnio).sort((a, b) => a.anio.localeCompare(b.anio)),
    porMes: Object.values(porMes).sort((a, b) => a.mes.localeCompare(b.mes)),
  };
}

module.exports = { proponer, validar, aplicar, resumen, totales, subconjuntoExacto };
