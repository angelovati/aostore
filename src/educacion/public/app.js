/* global Chart */
// AO Store UI base: helpers shared by every panel.
'use strict';

const $ = (s) => document.querySelector(s);
const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const ars0 = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const num = (v, d = 2) => (v == null ? '—' : v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const fecha = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

function mesLabel(p, largo = false) {
  if (!p) return '—';
  const [y, m] = p.split('-').map(Number);
  const nombre = new Date(y, m - 1, 15).toLocaleDateString('es-AR', { month: largo ? 'long' : 'short' }).replace('.', '');
  return `${nombre} ${y}`;
}

function baseOptions(yFormat) {
  const grid = css('--grid');
  const ink = css('--text-2');
  return {
    responsive: true,
    maintainAspectRatio: false,
    animation: { duration: 300 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: false, position: 'top', align: 'end', labels: { color: ink, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } },
      tooltip: {
        backgroundColor: css('--surface'), titleColor: css('--text'), bodyColor: css('--text-2'),
        borderColor: css('--border'), borderWidth: 1, padding: 10, cornerRadius: 8, displayColors: true, boxPadding: 4,
      },
    },
    scales: {
      x: { grid: { display: false }, border: { color: grid }, ticks: { color: ink, maxRotation: 0, autoSkip: true } },
      y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: yFormat, maxTicksLimit: 6 } },
    },
  };
}

const barra = (label, data, color, extra = {}) => ({
  label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 40, ...extra,
});

// ---- Gastos de Educación ----

// Amounts travel in cents
const pesos = (c) => (c == null ? '—' : ars.format(c / 100));
const pesos0 = (c) => ars0.format(c / 100);
// "(100.000)", "116.000", "$ 1.234,56" -> cents
function parseImporte(v) {
  let s = String(v ?? '').replace(/[$\s() ]/g, '').replace(/^-/, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^\d+(\.\d{1,2})?$/.test(s)) return null;
  return Math.round(Number(s) * 100);
}
const importeTexto = (c) => num(c / 100, c % 100 ? 2 : 0);

const ESTADO = {
  facturado: ['ok', '✓', 'Facturado'],
  parcial: ['parcial', '◐', 'Facturado en parte'],
  'sin-factura': ['falta', '!', 'Sin factura'],
  conciliada: ['ok', '✓', 'Conciliada'],
  incompleta: ['parcial', '◐', 'Faltan recibos'],
  'sin-recibos': ['falta', '!', 'Sin recibos'],
};
const badge = (estado) => {
  const [clase, icono, texto] = ESTADO[estado];
  return `<span class="badge ${clase}"><span aria-hidden="true">${icono}</span>${texto}</span>`;
};
const COMPARTIDO = '__compartido';
const nombreAlumno = (a) => a || 'Compartido';
const mismoAlumno = (recibo, factura) => !recibo.alumno || !factura.alumno || recibo.alumno === factura.alumno;

let state = null;
let charts = [];
let seleccion = null;
let alumno = localStorage.getItem('educ.alumno') || 'todos';
let filtro = localStorage.getItem('educ.filtro') || 'todos';

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  return body;
}

async function load() {
  try {
    state = await api('api/estado');
    render();
  } catch (err) {
    $('#avisos').innerHTML = `<div class="aviso error">No se pudo cargar: ${esc(err.message)}</div>`;
  }
}

function setState(s) {
  state = s;
  render();
}

// Comprobantes of the student chosen at the top
function visibles() {
  if (alumno === 'todos') return state.comprobantes;
  if (alumno === COMPARTIDO) return state.comprobantes.filter((c) => !c.alumno);
  return state.comprobantes.filter((c) => c.alumno === alumno);
}

function render() {
  const hayCompartidos = state.comprobantes.some((c) => !c.alumno);
  const opciones = [['todos', 'Todos'], ...state.alumnos.map((a) => [a, a])];
  if (hayCompartidos && state.alumnos.length) opciones.push([COMPARTIDO, 'Compartido']);
  if (!opciones.some(([v]) => v === alumno)) alumno = 'todos';
  const seg = $('#seg-alumno');
  seg.hidden = opciones.length <= 2 && !state.alumnos.length;
  seg.innerHTML = opciones.map(([v, t]) => `<button data-a="${esc(v)}" aria-pressed="${v === alumno}">${esc(t)}</button>`).join('');
  $('#lista-alumnos').innerHTML = state.alumnos.map((a) => `<option value="${esc(a)}">`).join('');

  const comps = visibles();
  renderAvisos(comps);
  renderPendiente(comps);
  renderKpis(comps);
  drawCharts(comps);
  renderTabla(comps);
  renderDetalle();
}

function renderAvisos(comps) {
  const avisos = [];
  const inc = comps.filter((c) => c.tipo === 'factura' && c.pendiente > 0);
  if (inc.length) {
    const falta = inc.reduce((s, c) => s + c.pendiente, 0);
    avisos.push(`<div class="aviso warn">! ${inc.length === 1 ? 'Una factura tiene' : `${inc.length} facturas tienen`} ${pesos(falta)} sin recibos que la respalden: ${inc.map((c) => esc(c.numero)).join(', ')}. ¿Falta cargar alguna transferencia?</div>`);
  }
  const sinAdj = comps.filter((c) => !c.adjunto).length;
  if (sinAdj && comps.length) {
    avisos.push(`<div class="aviso">${sinAdj === 1 ? 'Un comprobante no tiene' : `${sinAdj} comprobantes no tienen`} el archivo adjunto. Tocá la fila y usá “Adjuntar archivo”.</div>`);
  }
  $('#avisos').innerHTML = avisos.join('');
}

function renderPendiente(comps) {
  const el = $('#pendiente');
  if (!state.comprobantes.length) {
    el.hidden = false;
    el.className = 'pendiente aldia';
    el.innerHTML = `<div><div class="etiqueta">Empecemos</div><div class="meta">Todavía no hay comprobantes. Cargá el primer recibo o pegá las filas de tu planilla de Excel.</div></div>
      <div class="acciones"><button class="btn" data-accion="importar">Importar desde Excel</button><button class="btn primary" data-accion="nuevo">+ Cargar comprobante</button></div>`;
    return;
  }
  const pend = comps.filter((c) => c.tipo === 'recibo' && c.pendiente > 0).sort((a, b) => a.fecha.localeCompare(b.fecha));
  el.hidden = false;
  if (!pend.length) {
    el.className = 'pendiente aldia';
    el.innerHTML = `<div><div class="etiqueta">✓ Al día</div><div class="meta">Todos los pagos${alumno !== 'todos' ? ` de ${esc(nombreAlumno(alumno === COMPARTIDO ? '' : alumno))}` : ''} tienen su factura.</div></div>`;
    return;
  }
  const total = pend.reduce((s, c) => s + c.pendiente, 0);
  const viejo = pend[0];
  el.className = 'pendiente';
  el.innerHTML = `<div>
      <div class="etiqueta">Pagos sin factura</div>
      <div class="monto">${pesos(total)}</div>
      <div class="meta">${pend.length === 1 ? 'Un recibo espera' : `${pend.length} recibos esperan`} su factura · el más viejo es del ${fecha(viejo.fecha)} (hace ${viejo.diasPendiente} días)</div>
    </div>
    <div class="acciones"><button class="btn" data-accion="ver-pendientes">Ver cuáles</button><button class="btn primary" data-accion="nueva-factura">+ Cargar factura</button></div>`;
}

function renderKpis(comps) {
  const anio = state.hoy.slice(0, 4);
  const delAnio = comps.filter((c) => c.fecha.startsWith(anio));
  const suma = (l) => l.reduce((s, c) => s + c.importe, 0);
  const pagado = suma(delAnio.filter((c) => c.tipo === 'recibo'));
  const facturado = suma(delAnio.filter((c) => c.tipo === 'factura'));
  const nRec = delAnio.filter((c) => c.tipo === 'recibo').length;
  const nFac = delAnio.filter((c) => c.tipo === 'factura').length;
  const sinAdj = comps.filter((c) => !c.adjunto).length;
  const conc = comps.filter((c) => c.tipo === 'factura' && c.pendiente <= 0).length;
  const fac = comps.filter((c) => c.tipo === 'factura').length;
  $('#kpis').innerHTML = [
    ['Pagado en ' + anio, pesos0(pagado), `${nRec} ${nRec === 1 ? 'recibo' : 'recibos'}`],
    ['Facturado en ' + anio, pesos0(facturado), `${nFac} ${nFac === 1 ? 'factura' : 'facturas'} · deducible en Ganancias`],
    ['Facturas conciliadas', `${conc} de ${fac}`, fac === conc ? 'Todas cuadran con sus recibos' : `${fac - conc} con recibos de menos`],
    ['Sin archivo adjunto', String(sinAdj), sinAdj ? 'Adjuntá el PDF o una foto' : 'Todos los comprobantes tienen su archivo'],
  ].map(([k, v, d]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
}

function agrupar(comps, largo) {
  const m = {};
  for (const c of comps) {
    const k = c.fecha.slice(0, largo);
    m[k] ||= { pagado: 0, facturado: 0 };
    m[k][c.tipo === 'recibo' ? 'pagado' : 'facturado'] += c.importe / 100;
  }
  return Object.entries(m).sort(([a], [b]) => a.localeCompare(b));
}

function drawCharts(comps) {
  charts.forEach((c) => c.destroy());
  charts = [];
  $('#graficos').hidden = !comps.length;
  if (!comps.length || typeof Chart === 'undefined') return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const eje = (v) => ars0.format(v);
  const opciones = (titulo) => {
    const o = baseOptions(eje);
    o.plugins.legend.display = true;
    o.plugins.tooltip.callbacks = {
      title: (items) => titulo(items[0].label),
      label: (ctx) => ` ${ctx.dataset.label}: ${ars.format(ctx.parsed.y)}`,
    };
    return o;
  };
  const series = (rows) => [
    barra('Pagado', rows.map(([, v]) => v.pagado), css('--recibo')),
    barra('Facturado', rows.map(([, v]) => v.facturado), css('--factura')),
  ];
  // last 18 months
  const meses = agrupar(comps, 7).slice(-18);
  const mesesKeys = meses.map(([k]) => k);
  charts.push(new Chart($('#ch-mes'), {
    type: 'bar',
    data: { labels: mesesKeys.map((k) => mesLabel(k)), datasets: series(meses) },
    options: opciones((l) => mesLabel(mesesKeys[meses.findIndex(([k]) => mesLabel(k) === l)], true)),
  }));
  const anios = agrupar(comps, 4);
  charts.push(new Chart($('#ch-anio'), {
    type: 'bar',
    data: { labels: anios.map(([k]) => k), datasets: series(anios) },
    options: opciones((l) => `Año ${l}`),
  }));
}

function renderTabla(comps) {
  document.querySelectorAll('#seg-filtro button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.f === filtro)));
  let filas = comps;
  if (filtro === 'pendientes') filas = comps.filter((c) => c.pendiente > 0 || !c.adjunto);
  else if (filtro !== 'todos') filas = comps.filter((c) => c.tipo === filtro);
  const tbody = $('#tabla tbody');
  if (!filas.length) {
    tbody.innerHTML = `<tr><td colspan="8" class="vacio muted">${comps.length ? 'Nada para mostrar con este filtro.' : 'Todavía no hay comprobantes.'}</td></tr>`;
    return;
  }
  tbody.innerHTML = filas.map((c) => `<tr data-id="${c.id}" class="${c.pendiente > 0 ? 'destacada' : ''} ${c.id === seleccion ? 'sel' : ''}">
      <td>${fecha(c.fecha)}</td>
      <td>${esc(nombreAlumno(c.alumno))}</td>
      <td><span class="tipo ${c.tipo}">${c.tipo === 'recibo' ? 'Recibo' : 'Factura'}</span></td>
      <td>${esc(c.numero)}</td>
      <td class="num">${c.tipo === 'recibo' ? `(${pesos(c.importe)})` : pesos(c.importe)}</td>
      <td class="ref" title="${esc(c.referencia)}">${esc(c.referencia) || '—'}</td>
      <td>${badge(c.estado)}${c.pendiente > 0 && c.imputado > 0 ? ` <span class="muted small">falta ${pesos0(c.pendiente)}</span>` : ''}</td>
      <td>${c.adjunto ? `<a class="btn link" href="adjuntos/${c.id}" download title="Descargar ${esc(c.adjunto.nombre)}">⬇ Descargar</a>` : '<span class="muted">—</span>'}</td>
    </tr>`).join('');
}

function renderDetalle() {
  const el = $('#detalle');
  const c = seleccion && state.comprobantes.find((x) => x.id === seleccion);
  if (!c) {
    el.hidden = true;
    return;
  }
  el.hidden = false;
  const esFactura = c.tipo === 'factura';
  const dato = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
  const imps = c.imputaciones.length
    ? `<ul class="imps">${c.imputaciones.map((i) => `<li><span>${esFactura ? 'Recibo' : 'Factura'} <a href="#" class="btn link" data-ir="${i.con}">${esc(i.numero)}</a> del ${fecha(i.fecha)}${i.alumno && i.alumno !== c.alumno ? ` · ${esc(i.alumno)}` : ''}${i.monto < i.importe ? ` <span class="muted">(${pesos(i.monto)} de ${pesos(i.importe)})</span>` : ''}</span><span class="num">${pesos(i.monto)}</span></li>`).join('')}</ul>`
    : `<p class="muted">${esFactura ? 'Todavía no tiene recibos asociados.' : 'Todavía no hay una factura que lo incluya.'}</p>`;
  el.innerHTML = `<div class="det-head">
      <div><h2>${esFactura ? 'Factura' : 'Recibo'} ${esc(c.numero)} ${badge(c.estado)}</h2></div>
      <div class="acciones-det">
        <button class="btn" data-accion="editar">Editar</button>
        ${esFactura ? '<button class="btn" data-accion="reproponer">Volver a conciliar</button>' : ''}
        <button class="btn ghost" data-accion="borrar">Borrar</button>
        <button class="btn ghost" data-accion="cerrar" aria-label="Cerrar detalle">✕</button>
      </div>
    </div>
    <dl class="det-grid">
      ${dato('Fecha', fecha(c.fecha))}
      ${dato('Alumno', esc(nombreAlumno(c.alumno)))}
      ${dato('Importe', pesos(c.importe))}
      ${dato(esFactura ? 'Respaldado por recibos' : 'Ya facturado', pesos(c.imputado))}
      ${dato(esFactura ? 'Falta respaldar' : 'Falta facturar', c.pendiente > 0 ? `<b>${pesos(c.pendiente)}</b>` : '—')}
      ${dato('Referencia', esc(c.referencia) || '—')}
      ${c.nota ? dato('Nota', esc(c.nota)) : ''}
    </dl>
    <h2 style="margin-top:18px">${esFactura ? 'Recibos que paga' : 'Facturas que lo incluyen'}</h2>
    ${imps}
    <h2 style="margin-top:18px">Archivo</h2>
    <p class="muted small">${c.adjunto ? `${esc(c.adjunto.nombre || 'archivo')} · ${num(c.adjunto.tamano / 1024, 0)} KB · subido el ${fecha(c.adjunto.subido)}` : 'Sin archivo adjunto.'}</p>
    <div class="acciones-det">
      ${c.adjunto ? `<a class="btn" href="adjuntos/${c.id}" download>⬇ Descargar</a><a class="btn" href="adjuntos/${c.id}?ver=1" target="_blank" rel="noopener">Ver</a>` : ''}
      <button class="btn ${c.adjunto ? 'ghost' : 'primary'}" data-accion="adjuntar">${c.adjunto ? 'Reemplazar archivo' : 'Adjuntar archivo'}</button>
      ${c.adjunto ? '<button class="btn ghost" data-accion="quitar-adjunto">Quitar archivo</button>' : ''}
      <input type="file" id="file-adjunto" accept="application/pdf,image/*" hidden>
    </div>`;
}

async function subirAdjunto(id, file) {
  if (file.size > 25 * 1024 * 1024) throw new Error('El archivo supera los 25 MB');
  const res = await fetch(`api/comprobantes/${id}/adjunto`, {
    method: 'PUT',
    headers: { 'Content-Type': file.type || 'application/octet-stream', 'X-Nombre': encodeURIComponent(file.name) },
    body: file,
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  return body;
}

// ---- Load / edit dialog ----

const dlg = $('#dlg-comp');
const form = $('#form-comp');
let editando = null;
let tipo = 'recibo';
let propuestaPedida = 0;

function setTipo(t) {
  tipo = t;
  document.querySelectorAll('#seg-tipo button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.t === t)));
  document.querySelectorAll('#seg-tipo button').forEach((b) => { b.disabled = Boolean(editando); });
  $('#bloque-imps').hidden = t !== 'factura';
  form.numero.placeholder = t === 'factura' ? '00001-00003790' : 'N.º de operación';
  form.referencia.placeholder = t === 'factura' ? 'CUOTA MAYO' : 'Código de la transferencia';
  if (t === 'factura') pedirPropuesta();
}

function abrirForm(c = null, t = 'recibo') {
  editando = c;
  form.reset();
  $('#err-comp').textContent = '';
  $('#dlg-titulo').textContent = c ? `Editar ${c.tipo} ${c.numero}` : 'Cargar comprobante';
  if (c) {
    form.alumno.value = c.alumno;
    form.fecha.value = c.fecha;
    form.numero.value = c.numero;
    form.importe.value = importeTexto(c.importe);
    form.referencia.value = c.referencia;
    form.nota.value = c.nota || '';
  } else {
    form.fecha.value = state.hoy;
    const ultimo = localStorage.getItem('educ.ultimoAlumno');
    form.alumno.value = alumno !== 'todos' && alumno !== COMPARTIDO ? alumno : ultimo || '';
  }
  form.archivo.parentElement.hidden = Boolean(c);
  setTipo(c ? c.tipo : t);
  dlg.showModal();
}

// Receipts this invoice could use, with what the proposal (or the saved matching) assigns
let candidatos = [];
function armarCandidatos(asignado) {
  const f = { alumno: form.alumno.value.trim() };
  const propio = Object.fromEntries((editando?.imputaciones || []).map((i) => [i.con, i.monto]));
  candidatos = state.comprobantes
    .filter((r) => r.tipo === 'recibo' && mismoAlumno(r, f))
    .map((r) => ({ ...r, disponible: r.pendiente + (propio[r.id] || 0) }))
    .filter((r) => r.disponible > 0 || asignado[r.id])
    .sort((a, b) => b.fecha.localeCompare(a.fecha));
  const cont = $('#cand');
  if (!candidatos.length) {
    cont.innerHTML = '<p class="muted small">No hay recibos sin facturar para este alumno. Podés guardar igual: la factura va a quedar marcada como “Sin recibos”.</p>';
  } else {
    cont.innerHTML = candidatos.map((r) => {
      const m = asignado[r.id] || 0;
      return `<div class="cand-row" data-id="${r.id}">
        <input type="checkbox" ${m ? 'checked' : ''} aria-label="Usar el recibo ${esc(r.numero)}">
        <span>${fecha(r.fecha)} · ${esc(r.numero)}${r.alumno ? '' : ' <span class="muted">(compartido)</span>'}</span>
        <span class="muted num cand-saldo">disp. ${pesos0(r.disponible)}</span>
        <input type="text" inputmode="decimal" value="${m ? importeTexto(m) : ''}" aria-label="Monto del recibo ${esc(r.numero)}">
      </div>`;
    }).join('');
  }
  actualizarSuma();
}

function leerImputaciones() {
  return [...document.querySelectorAll('#cand .cand-row')]
    .filter((row) => row.querySelector('input[type=checkbox]').checked)
    .map((row) => ({ recibo: row.dataset.id, monto: parseImporte(row.querySelector('input[type=text]').value) || 0 }));
}

function actualizarSuma() {
  const total = parseImporte(form.importe.value) || 0;
  const suma = leerImputaciones().reduce((s, i) => s + i.monto, 0);
  const el = $('#cand-sum');
  let msg;
  if (!total) msg = '<span class="muted">Cargá el importe de la factura</span>';
  else if (suma === total) msg = '<span class="ok">✓ Cuadra justo</span>';
  else if (suma < total) msg = `<span class="mal">Faltan ${pesos(total - suma)}</span>`;
  else msg = `<span class="mal">Sobran ${pesos(suma - total)}</span>`;
  el.innerHTML = `<span>Suma ${pesos(suma)} de ${pesos(total)}</span>${msg}`;
}

async function pedirPropuesta() {
  if (tipo !== 'factura') return;
  const importe = parseImporte(form.importe.value);
  const yo = ++propuestaPedida;
  if (editando) {
    // keep the saved matching until the user asks for a new one
    armarCandidatos(Object.fromEntries(editando.imputaciones.map((i) => [i.con, i.monto])));
    $('#imps-ayuda').textContent = 'Así está conciliada hoy. Podés cambiar los recibos o los montos.';
    return;
  }
  if (!importe || !form.fecha.value) {
    armarCandidatos({});
    $('#imps-ayuda').textContent = 'Cargá la fecha y el importe y te propongo los recibos.';
    return;
  }
  try {
    const p = await api('api/proponer', { method: 'POST', body: JSON.stringify({ fecha: form.fecha.value, importe, alumno: form.alumno.value.trim() }) });
    if (yo !== propuestaPedida) return;
    armarCandidatos(Object.fromEntries(p.imputaciones.map((i) => [i.recibo, i.monto])));
    $('#imps-ayuda').textContent = p.exacto
      ? 'Propuesta automática: estos recibos suman justo el importe.'
      : p.imputaciones.length
        ? `Propuesta automática con una imputación parcial${p.faltante ? `; aun así faltan ${pesos(p.faltante)}` : ''}. Revisala antes de guardar.`
        : 'No encontré recibos sin facturar para esta factura.';
  } catch (err) {
    $('#imps-ayuda').textContent = err.message;
  }
}

let timer = null;
const proponerLuego = () => {
  clearTimeout(timer);
  timer = setTimeout(pedirPropuesta, 300);
};
form.importe.addEventListener('input', () => { actualizarSuma(); if (!editando) proponerLuego(); });
form.fecha.addEventListener('change', () => { if (!editando) proponerLuego(); });
form.alumno.addEventListener('change', () => { if (!editando) proponerLuego(); else pedirPropuesta(); });
$('#cand').addEventListener('input', (e) => {
  const row = e.target.closest('.cand-row');
  if (!row) return;
  const chk = row.querySelector('input[type=checkbox]');
  const monto = row.querySelector('input[type=text]');
  if (e.target === chk) {
    if (chk.checked && !parseImporte(monto.value)) {
      const r = candidatos.find((x) => x.id === row.dataset.id);
      const falta = (parseImporte(form.importe.value) || 0) - leerImputaciones().reduce((s, i) => s + i.monto, 0);
      monto.value = importeTexto(Math.max(0, Math.min(r.disponible, falta > 0 ? falta : r.disponible)));
    }
    if (!chk.checked) monto.value = '';
  } else if (e.target === monto) {
    chk.checked = Boolean(parseImporte(monto.value));
  }
  actualizarSuma();
});
document.querySelectorAll('#seg-tipo button').forEach((b) => b.addEventListener('click', () => setTipo(b.dataset.t)));
$('#btn-cancelar').addEventListener('click', () => dlg.close());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = $('#err-comp');
  err.textContent = '';
  const importe = parseImporte(form.importe.value);
  if (!importe) {
    err.textContent = 'Revisá el importe (por ejemplo 116.000 o 1.234,56)';
    return;
  }
  const body = {
    tipo,
    alumno: form.alumno.value.trim(),
    fecha: form.fecha.value,
    numero: form.numero.value.trim(),
    importe,
    centavos: true,
    referencia: form.referencia.value.trim(),
    nota: form.nota.value.trim(),
  };
  if (tipo === 'factura') {
    body.imputaciones = leerImputaciones().filter((i) => i.monto > 0);
    const suma = body.imputaciones.reduce((s, i) => s + i.monto, 0);
    if (suma > importe) {
      err.textContent = 'Los recibos suman más que la factura: bajá algún monto.';
      return;
    }
  }
  const btn = $('#btn-guardar');
  btn.disabled = true;
  try {
    let s;
    let id = editando?.id;
    if (editando) {
      s = await api(`api/comprobantes/${id}`, { method: 'PUT', body: JSON.stringify(body) });
    } else {
      s = await api('api/comprobantes', { method: 'POST', body: JSON.stringify(body) });
      id = s.id;
      const file = form.archivo.files[0];
      if (file) {
        try {
          s = await subirAdjunto(id, file);
        } catch (e2) {
          alert(`El comprobante se guardó, pero el archivo no: ${e2.message}`);
        }
      }
    }
    localStorage.setItem('educ.ultimoAlumno', body.alumno);
    seleccion = id;
    dlg.close();
    setState(s);
    document.querySelector(`#tabla tr[data-id="${id}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  } catch (e2) {
    err.textContent = e2.message;
  } finally {
    btn.disabled = false;
  }
});

// ---- Import dialog ----

const dlgImp = $('#dlg-importar');
const formImp = $('#form-importar');
function abrirImportar() {
  formImp.reset();
  $('#err-importar').textContent = '';
  formImp.alumno.value = alumno !== 'todos' && alumno !== COMPARTIDO ? alumno : '';
  dlgImp.showModal();
}
$('#btn-importar').addEventListener('click', abrirImportar);
$('#btn-cancelar-imp').addEventListener('click', () => dlgImp.close());
formImp.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    const r = await api('api/importar', { method: 'POST', body: JSON.stringify({ texto: formImp.texto.value, alumno: formImp.alumno.value.trim() }) });
    const i = r.importado;
    if (!i.recibos && !i.facturas && i.errores.length) {
      $('#err-importar').textContent = i.errores.slice(0, 3).join(' · ');
      return;
    }
    dlgImp.close();
    setState(r);
    alert(`Importados: ${i.recibos} recibos y ${i.facturas} facturas${i.repetidos ? ` (${i.repetidos} ya estaban)` : ''}.${i.errores.length ? `\n\nNo se pudieron leer:\n${i.errores.join('\n')}` : ''}`);
  } catch (err) {
    $('#err-importar').textContent = err.message;
  }
});

// ---- Page events ----

$('#btn-nuevo').addEventListener('click', () => abrirForm());
$('#seg-alumno').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  alumno = b.dataset.a;
  localStorage.setItem('educ.alumno', alumno);
  render();
});
$('#seg-filtro').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  filtro = b.dataset.f;
  localStorage.setItem('educ.filtro', filtro);
  render();
});
$('#tabla tbody').addEventListener('click', (e) => {
  if (e.target.closest('a')) return;
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  seleccion = seleccion === tr.dataset.id ? null : tr.dataset.id;
  render();
  if (seleccion) $('#detalle').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
});
$('#pendiente').addEventListener('click', (e) => {
  const a = e.target.closest('[data-accion]')?.dataset.accion;
  if (a === 'nuevo') abrirForm();
  if (a === 'importar') abrirImportar();
  if (a === 'nueva-factura') abrirForm(null, 'factura');
  if (a === 'ver-pendientes') {
    filtro = 'pendientes';
    render();
    $('#tabla').scrollIntoView({ behavior: 'smooth' });
  }
});
$('#detalle').addEventListener('click', async (e) => {
  const ir = e.target.closest('[data-ir]');
  if (ir) {
    e.preventDefault();
    seleccion = ir.dataset.ir;
    render();
    return;
  }
  const a = e.target.closest('[data-accion]')?.dataset.accion;
  const c = state.comprobantes.find((x) => x.id === seleccion);
  if (!a || !c) return;
  try {
    if (a === 'cerrar') {
      seleccion = null;
      render();
    } else if (a === 'editar') abrirForm(c);
    else if (a === 'adjuntar') $('#file-adjunto').click();
    else if (a === 'quitar-adjunto') {
      if (confirm('¿Quitar el archivo adjunto? No se puede deshacer (salvo desde un backup).')) {
        setState(await api(`api/comprobantes/${c.id}/adjunto`, { method: 'DELETE' }));
      }
    } else if (a === 'reproponer') {
      if (confirm('Se borra cómo está conciliada esta factura y se vuelve a proponer automáticamente. ¿Seguir?')) {
        setState(await api(`api/comprobantes/${c.id}/imputaciones`, { method: 'PUT', body: JSON.stringify({ auto: true }) }));
      }
    } else if (a === 'borrar') {
      if (confirm(`¿Borrar ${c.tipo === 'recibo' ? 'el recibo' : 'la factura'} ${c.numero}${c.adjunto ? ' y su archivo' : ''}? Las imputaciones que lo usan se liberan.`)) {
        seleccion = null;
        setState(await api(`api/comprobantes/${c.id}`, { method: 'DELETE' }));
      }
    }
  } catch (err) {
    alert(err.message);
  }
});
$('#detalle').addEventListener('change', async (e) => {
  if (e.target.id !== 'file-adjunto' || !e.target.files[0]) return;
  try {
    setState(await subirAdjunto(seleccion, e.target.files[0]));
  } catch (err) {
    alert(err.message);
  }
});

$('#btn-restaurar').addEventListener('click', () => $('#file-restaurar').click());
$('#file-restaurar').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file || !confirm('Se reemplazan todos los datos por los del backup (los actuales quedan guardados como copia de seguridad). ¿Seguir?')) return;
  try {
    const res = await fetch('api/backup', { method: 'POST', body: file });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error);
    setState(body);
    alert(`Backup restaurado: ${body.restaurado.comprobantes} comprobantes y ${body.restaurado.adjuntos} archivos.`);
  } catch (err) {
    alert(`No se pudo restaurar: ${err.message}`);
  }
});

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state && render());
document.addEventListener('visibilitychange', () => { if (!document.hidden && !dlg.open && !dlgImp.open) load(); });
setInterval(() => { if (!document.hidden && !dlg.open && !dlgImp.open) load(); }, 10 * 60 * 1000);
load();
