/* global Chart */
// AO Store UI base: helpers shared by every panel (copy to the top of public/app.js).
'use strict';

const $ = (s) => document.querySelector(s);
// Argentine formats: "$ 136.969,51", "1.234,5"
const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const ars0 = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const num = (v, d = 2) => (v == null ? '—' : v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v) => (v == null ? '—' : ars.format(v));
const fecha = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—'); // "29/11/2026"
const pct = (a, b) => (a == null || !b ? null : ((a - b) / b) * 100);
// "+3,2 %" / "-0,8 %" / "0,0 %" (never "-0,0 %")
const signo = (d) => { const r = Math.round(d * 10) / 10 || 0; return `${r > 0 ? '+' : ''}${num(r, 1)} %`; };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// "2026-07" -> "jul 2026"
function mesLabel(p, largo = false) {
  if (!p) return '—';
  const [y, m] = p.split('-').map(Number);
  const nombre = new Date(y, m - 1, 15).toLocaleDateString('es-AR', { month: largo ? 'long' : 'short' }).replace('.', '');
  return `${nombre} ${y}`;
}

// Status badge: icon + text, never color alone
const ESTADOS = {
  ok: ['✓', 'Al día'],
  pendiente: ['●', 'Pendiente'],
  vencida: ['!', 'Vencida'],
  provisoria: ['◷', 'A confirmar'],
};
const badge = (clase, [icono, texto] = ESTADOS[clase]) =>
  `<span class="badge ${clase}"><span aria-hidden="true">${icono}</span>${texto}</span>`;

// Chart.js options that follow the theme tokens (light and dark)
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

// Bars with rounded top, flat base; lines with ringed points
const barra = (label, data, color, extra = {}) => ({
  label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 40, ...extra,
});
const linea = (label, data, color, extra = {}) => ({
  label, data, borderColor: color, backgroundColor: color, borderWidth: 2, pointRadius: 5, pointHoverRadius: 7,
  pointBorderColor: css('--surface'), pointBorderWidth: 2, tension: 0.25, ...extra,
});

// ---------------------------------------------------------------------------
// Ingresos panel
// ---------------------------------------------------------------------------

let est = null; // /api/estado
let pan = null; // /api/panel
let ingresos = [];
let charts = [];
let editando = null; // id of the income in the form

const PREFS_KEY = 'ingresos-prefs';
const prefs = { vista: 'panel', cats: null, meses: '24', desde: '', hasta: '', dolar: 'oficial', comp: 'indice', anio: '', ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') };
const savePrefs = () => localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  return body;
}

const monedaDe = (codigo) => est?.monedas.find((m) => m.codigo === codigo) || { simbolo: codigo, codigo };
const plata = (v, codigo = 'ARS', d = 0) => (v == null ? '—' : `${monedaDe(codigo).simbolo} ${num(v, d)}`);
const usd = (v, d = 0) => (v == null ? '—' : `US$ ${num(v, d)}`);
const corto = (v) => {
  const a = Math.abs(v);
  if (a >= 1e9) return `${num(v / 1e9, 1)} mil M`;
  if (a >= 1e6) return `${num(v / 1e6, a >= 1e7 ? 0 : 1)} M`;
  if (a >= 1e3) return `${num(v / 1e3, 0)} mil`;
  return num(v, 0);
};
const casaNombre = () => est?.casas[prefs.dolar] || 'Oficial';
const catDe = (id) => est?.categorias.find((c) => c.id === id);
const cuentaDe = (id) => est?.cuentas.find((c) => c.id === id);
const setSeg = (sel, v) => document.querySelectorAll(`${sel} button`).forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === String(v))));
const tono = (d) => (d == null ? '' : d > 0.05 ? 'sube' : d < -0.05 ? 'baja' : '');
const variacion = (a, b) => { const d = pct(a, b); return d == null ? '—' : signo(d); };

// ---------------- Loading ----------------

async function loadEstado() {
  est = await api('api/estado');
  renderHeader();
  renderAvisos();
  renderFiltros();
  renderConfig();
  llenarSelects();
}

async function loadPanel() {
  const q = new URLSearchParams({ meses: prefs.meses === 'rango' ? 0 : prefs.meses, dolar: prefs.dolar });
  if (prefs.meses === 'rango') {
    if (prefs.desde) q.set('desde', prefs.desde);
    if (prefs.hasta) q.set('hasta', prefs.hasta);
  }
  if (prefs.cats) q.set('categorias', prefs.cats.join(',') || '_ninguna');
  pan = await api(`api/panel?${q}`);
  renderPanel();
}

async function loadIngresos() {
  ingresos = await api('api/ingresos');
  renderIngresos();
}

async function loadAll() {
  try {
    await loadEstado();
    await Promise.all([loadPanel(), loadIngresos()]);
  } catch (err) {
    $('#avisos').innerHTML = `<div class="aviso error">No se pudieron cargar los datos: ${esc(err.message)}</div>`;
  }
  if (est?.actualizando) setTimeout(loadAll, 5000);
}

// ---------------- Header, warnings, tabs ----------------

function cuando(iso) {
  if (!iso) return 'nunca';
  const d = new Date(iso);
  return `${fecha(d.toISOString())} ${d.toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}`;
}

function renderHeader() {
  const i = est.indicadores;
  $('#sync-text').textContent = est.actualizando
    ? 'Actualizando indicadores…'
    : `Indicadores: ${cuando(i.actualizado)} · todos los días a las ${est.horaRevision} h`;
  $('#btn-actualizar').disabled = est.actualizando;
}

const NOMBRES_FUENTE = {
  dolar_oficial: 'Dólar oficial', dolar_bolsa: 'Dólar MEP', dolar_blue: 'Dólar blue',
  ipc_indec: 'IPC INDEC', inflacion: 'Inflación mensual', cer: 'CER', uva: 'UVA',
};

function renderAvisos() {
  const out = [];
  const f = est.indicadores.fuentes;
  const mal = Object.entries(f).filter(([, s]) => !s.ok);
  if (mal.length) {
    out.push(`<div class="aviso warn">No se pudo actualizar: ${mal.map(([k, s]) => `${esc(NOMBRES_FUENTE[k] || k)} (${esc(s.error)})`).join(', ')}. Se usan los datos anteriores y se reintenta en una hora.</div>`);
  }
  if (!est.indicadores.actualizado && !est.actualizando) {
    out.push('<div class="aviso warn">Todavía no se bajaron los indicadores. Tocá “Actualizar indicadores”.</div>');
  }
  $('#avisos').innerHTML = out.join('');
  $('#fuentes').innerHTML = Object.entries(NOMBRES_FUENTE).map(([k, n]) => {
    const s = f[k];
    if (!s) return `<span>${n}: —</span>`;
    const hasta = s.hasta ? (s.hasta.length === 7 ? mesLabel(s.hasta) : fecha(s.hasta)) : '—';
    return `<span class="${s.ok ? 'ok' : 'mal'}">${n}: hasta ${hasta}</span>`;
  }).join('');
}

function mostrarVista(v) {
  prefs.vista = v;
  savePrefs();
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.vista === v)));
  for (const id of ['panel', 'ingresos', 'config']) $(`#v-${id}`).hidden = id !== v;
  if (v === 'panel' && pan) drawCharts();
}

// ---------------- Panel ----------------

function renderFiltros() {
  const sel = prefs.cats ? new Set(prefs.cats) : null;
  const todas = !sel || est.categorias.every((c) => sel.has(c.id));
  $('#f-categorias').innerHTML = `<button class="chip todas" data-cat="*" aria-pressed="${todas}">Todas</button>`
    + est.categorias.map((c) => `<button class="chip" data-cat="${esc(c.id)}" aria-pressed="${!sel || sel.has(c.id)}"><span class="dot" style="background:${esc(c.color)}"></span>${esc(c.nombre)}</button>`).join('');
  $('#f-dolar').innerHTML = Object.entries(est.casas).map(([k, n]) => `<button data-v="${k}">${esc(n)}</button>`).join('');
  if (!est.casas[prefs.dolar]) prefs.dolar = 'oficial';
  setSeg('#f-dolar', prefs.dolar);
  setSeg('#f-meses', prefs.meses);
  renderRango();
  setSeg('#f-comp', prefs.comp);
}

// Custom range: defaults to the range on screen, so switching to it changes nothing at first
function renderRango() {
  const on = prefs.meses === 'rango';
  $('#f-rango').hidden = !on;
  if (!on) return;
  const r = est.resumen || {};
  $('#f-desde').value = prefs.desde || pan?.desde || r.desde || '';
  $('#f-hasta').value = prefs.hasta || pan?.hasta || r.hasta || '';
}

function conIngresos() {
  return pan.meses.filter((m) => m.ars > 0);
}

function kpi(k, v, d, clase = '') {
  return `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="d ${clase}">${d}</div></div>`;
}

function renderKpis() {
  const ms = conIngresos();
  if (!ms.length) {
    $('#kpis').innerHTML = `<div class="card vacio" style="grid-column:1/-1"><p><b>Todavía no hay ingresos en este período${prefs.cats ? ' para las categorías elegidas' : ''}.</b></p><p class="muted">Cargalos en la pestaña “Ingresos”, de a uno o con una planilla CSV.</p></div>`;
    return;
  }
  const ult = ms[ms.length - 1];
  const ant = ms[ms.length - 2];
  const [y, mm] = ult.mes.split('-').map(Number);
  const mes12 = `${y - 1}-${String(mm).padStart(2, '0')}`;
  const hace = pan.meses.find((m) => m.mes === mes12 && m.ars > 0);
  const out = [];
  out.push(kpi(`Ingresos de ${mesLabel(ult.mes, true)}`, plata(ult.ars),
    ant ? `${variacion(ult.ars, ant.ars)} vs. ${mesLabel(ant.mes)}` : 'Primer mes del período', tono(pct(ult.ars, ant?.ars))));
  const refUsd = hace || ant;
  out.push(kpi(`En dólares (${esc(casaNombre())})`, usd(ult.usd),
    refUsd ? `${variacion(ult.usd, refUsd.usd)} vs. ${mesLabel(refUsd.mes)}` : `Dólar a $ ${num(ult.dolar, 0)}`, tono(pct(ult.usd, refUsd?.usd))));
  // The inflation-based tiles use the last month with a published CPI
  const ui = [...ms].reverse().find((m) => !m.ipcEstimado);
  if (ui) {
    const [yi, mi] = ui.mes.split('-').map(Number);
    const m12 = `${yi - 1}-${String(mi).padStart(2, '0')}`;
    const h = pan.meses.find((m) => m.mes === m12 && m.ars > 0);
    if (h && h.real) {
      const d = pct(ui.real, h.real);
      out.push(kpi('Poder de compra en un año', signo(d), `${mesLabel(ui.mes)} vs. ${mesLabel(m12)}, descontando el IPC`, tono(d)));
    }
    if (ui.poder.ipc != null && ui.mes !== pan.base) {
      const d = ui.poder.ipc - 100;
      const extra = [ui.poder.cer != null ? `CER ${signo(ui.poder.cer - 100)}` : null, ui.poder.uva != null ? `UVA ${signo(ui.poder.uva - 100)}` : null, ui.poder.dolar != null ? `dólar ${signo(ui.poder.dolar - 100)}` : null].filter(Boolean).join(' · ');
      out.push(kpi(`Contra el IPC, ${mesLabel(pan.base)} a ${mesLabel(ui.mes)}`, signo(d), extra ? `Contra ${extra}` : 'Ingresos vs. inflación acumulada', tono(d)));
    }
  }
  const prom = ms.reduce((s, m) => s + m.real, 0) / ms.length;
  out.push(kpi('Promedio mensual', plata(prom), pan.ipcUltimo ? `A precios de ${mesLabel(pan.ipcUltimo)}, ${ms.length} meses con ingresos` : `${ms.length} meses con ingresos`));
  $('#kpis').innerHTML = out.join('');
}

function renderTabla() {
  const rows = [...pan.meses].reverse();
  const porMes = new Map(pan.meses.map((m) => [m.mes, m]));
  $('#t-meses tbody').innerHTML = rows.filter((m) => m.ars > 0).map((m) => {
    const i = pan.meses.indexOf(m);
    const ant = pan.meses.slice(0, i).reverse().find((x) => x.ars > 0);
    const [y, mm] = m.mes.split('-').map(Number);
    const hace = porMes.get(`${y - 1}-${String(mm).padStart(2, '0')}`);
    const dm = pct(m.ars, ant?.ars);
    const dr = hace?.ars ? pct(m.real, hace.real) : null;
    const dp = m.poder.ipc != null ? m.poder.ipc - 100 : null;
    const falta = m.sinCotizacion ? ` <span class="estimado" title="${m.sinCotizacion} ingresos sin cotización">*</span>` : '';
    return `<tr>
      <td>${mesLabel(m.mes)}</td>
      <td class="num">${plata(m.ars)}${falta}</td>
      <td class="num">${usd(m.usd)}</td>
      <td class="num">${m.dolar ? `$ ${num(m.dolar, 2)}` : '—'}</td>
      <td class="num ${m.ipcEstimado ? 'estimado' : ''}" ${m.ipcEstimado ? 'title="Sin IPC publicado: sin ajustar"' : ''}>${plata(m.real)}</td>
      <td class="num ${tono(dm)}">${dm == null ? '—' : signo(dm)}</td>
      <td class="num ${tono(dr)}">${dr == null ? '—' : signo(dr)}</td>
      <td class="num ${tono(dp)}">${dp == null || m.mes === pan.base ? '—' : signo(dp)}</td>
    </tr>`;
  }).join('') || '<tr><td colspan="8" class="muted">Sin ingresos en el período.</td></tr>';
}

function renderPanel() {
  renderKpis();
  renderTabla();
  $('#sub-usd').textContent = `US$ por mes, al dólar ${casaNombre().toLowerCase()} del día de cada cobro`;
  $('#sub-real').textContent = pan.ipcUltimo ? `Pesos de cada mes y pesos a precios de ${mesLabel(pan.ipcUltimo, true)} (ajustados por IPC)` : 'Faltan los datos del IPC';
  $('#sub-comp').textContent = prefs.comp === 'indice'
    ? `Base 100 en ${pan.base ? mesLabel(pan.base, true) : 'el primer mes con ingresos'}: si tu línea queda arriba de un indicador, le ganaste`
    : 'Tus ingresos divididos por cada indicador, base 100: arriba de 100 ganaste poder de compra, abajo perdiste';
  if (prefs.vista === 'panel') drawCharts();
}

function drawCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
  if (typeof Chart === 'undefined' || !pan) return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const ms = pan.meses;
  const labels = ms.map((m) => mesLabel(m.mes));
  const muchos = ms.length > 30;
  const pr = muchos ? 0 : 3;
  const tituloMes = (items) => mesLabel(ms[items[0].dataIndex].mes, true);

  // 1. Income vs. indicators
  const comp = baseOptions((v) => num(v, 0));
  comp.scales.y.beginAtZero = false;
  comp.plugins.legend.display = true;
  comp.plugins.tooltip.callbacks = {
    title: tituloMes,
    label: (ctx) => (ctx.parsed.y == null ? null : prefs.comp === 'indice'
      ? ` ${ctx.dataset.label}: ${num(ctx.parsed.y, 1)}`
      : ` ${ctx.dataset.label}: ${signo(ctx.parsed.y - 100)}`),
    footer: (items) => {
      const m = ms[items[0].dataIndex];
      return m.ipcEstimado && m.ars ? 'IPC de este mes aún sin publicar' : '';
    },
  };
  const ds = prefs.comp === 'indice'
    ? [
      linea('Tus ingresos', ms.map((m) => m.indice.ingreso), css('--ingreso'), { borderWidth: 3, pointRadius: pr, spanGaps: true, order: 0 }),
      linea('IPC', ms.map((m) => m.indice.ipc), css('--ipc'), { pointRadius: 0, order: 1 }),
      linea('CER', ms.map((m) => m.indice.cer), css('--cer'), { pointRadius: 0, borderDash: [6, 4], order: 2 }),
      linea('UVA', ms.map((m) => m.indice.uva), css('--uva'), { pointRadius: 0, borderDash: [2, 3], order: 2 }),
      linea(`Dólar ${casaNombre().toLowerCase()}`, ms.map((m) => m.indice.dolar), css('--dolar'), { pointRadius: 0, order: 3 }),
    ]
    : [
      linea('vs. IPC', ms.map((m) => m.poder.ipc), css('--ipc'), { pointRadius: pr, spanGaps: true }),
      linea('vs. CER', ms.map((m) => m.poder.cer), css('--cer'), { pointRadius: pr, spanGaps: true, borderDash: [6, 4] }),
      linea('vs. UVA', ms.map((m) => m.poder.uva), css('--uva'), { pointRadius: pr, spanGaps: true, borderDash: [2, 3] }),
      linea(`vs. dólar ${casaNombre().toLowerCase()}`, ms.map((m) => m.poder.dolar), css('--dolar'), { pointRadius: pr, spanGaps: true }),
      linea('Sin cambios', ms.map(() => 100), css('--muted'), { pointRadius: 0, pointHoverRadius: 0, borderWidth: 1, borderDash: [2, 3], tension: 0 }),
    ];
  charts.push(new Chart($('#ch-comp'), { type: 'line', data: { labels, datasets: ds }, options: comp }));

  // 2. Income in dollars
  const s1 = css('--ingreso');
  const ou = baseOptions((v) => `US$ ${corto(v)}`);
  ou.plugins.tooltip.callbacks = {
    title: tituloMes,
    label: (ctx) => ` ${usd(ctx.parsed.y)}`,
    footer: (items) => {
      const m = ms[items[0].dataIndex];
      return [m.dolar ? `Dólar ${casaNombre().toLowerCase()} a fin de mes: $ ${num(m.dolar, 2)}` : '', m.sinCotizacion ? `${m.sinCotizacion} ingresos sin cotización` : ''].filter(Boolean).join('\n');
    },
  };
  charts.push(new Chart($('#ch-usd'), {
    type: 'bar',
    data: { labels, datasets: [barra('Dólares', ms.map((m) => m.usd || null), ms.map((m) => (m.sinCotizacion ? `${s1}66` : s1)))] },
    options: ou,
  }));

  // 3. Nominal vs. inflation-adjusted pesos
  const or = baseOptions((v) => `$ ${corto(v)}`);
  or.plugins.legend.display = true;
  or.plugins.tooltip.callbacks = {
    title: tituloMes,
    label: (ctx) => ` ${ctx.dataset.label}: ${plata(ctx.parsed.y)}`,
    footer: (items) => (ms[items[0].dataIndex].ipcEstimado && ms[items[0].dataIndex].ars ? 'IPC aún sin publicar: sin ajustar' : ''),
  };
  charts.push(new Chart($('#ch-real'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        linea(pan.ipcUltimo ? `A precios de ${mesLabel(pan.ipcUltimo)}` : 'Ajustado', ms.map((m) => m.real || null), s1, { type: 'line', pointRadius: pr, spanGaps: true, order: 0 }),
        barra('Pesos de cada mes', ms.map((m) => m.ars || null), css('--nominal'), { order: 1 }),
      ],
    },
    options: or,
  }));

  // 4. By category (stacked)
  const oc = baseOptions((v) => `$ ${corto(v)}`);
  oc.scales.x.stacked = true;
  oc.scales.y.stacked = true;
  oc.plugins.legend.display = true;
  oc.plugins.tooltip.callbacks = {
    title: tituloMes,
    label: (ctx) => (ctx.parsed.y ? ` ${ctx.dataset.label}: ${plata(ctx.parsed.y)}` : null),
    footer: (items) => `Total: ${plata(ms[items[0].dataIndex].ars)}`,
  };
  const usadas = est.categorias.filter((c) => pan.categorias.includes(c.id) && ms.some((m) => m.porCategoria[c.id]));
  charts.push(new Chart($('#ch-cat'), {
    type: 'bar',
    data: { labels, datasets: usadas.map((c) => barra(c.nombre, ms.map((m) => m.porCategoria[c.id] || null), c.color, { borderSkipped: false, borderRadius: 2 })) },
    options: oc,
  }));
}

// ---------------- Incomes ----------------

function llenarSelects() {
  const f = $('#f-ingreso');
  const keep = (sel, html) => { const v = sel.value; sel.innerHTML = html; if (v && [...sel.options].some((o) => o.value === v)) sel.value = v; };
  keep(f.categoria, est.categorias.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)}</option>`).join(''));
  keep(f.cuenta, '<option value="">Sin cuenta</option>' + est.cuentas.map((c) => `<option value="${esc(c.id)}">${esc(c.nombre)} (${esc(c.moneda)})</option>`).join(''));
  keep(f.moneda, est.monedas.map((m) => `<option value="${esc(m.codigo)}">${esc(m.codigo)} · ${esc(m.nombre)}</option>`).join(''));
  if (!f.fecha.value) limpiarForm();
  ajustarTc();
}

function ajustarTc() {
  const f = $('#f-ingreso');
  const m = monedaDe(f.moneda.value);
  const l = $('#l-tc');
  l.hidden = m.cotizacion === 'base';
  l.firstChild.textContent = m.cotizacion === 'manual' ? `Pesos por ${m.simbolo} ` : 'Tipo de cambio ';
  f.tipoCambio.required = m.cotizacion === 'manual';
  f.tipoCambio.placeholder = m.cotizacion === 'manual' ? 'Obligatorio' : 'Opcional: si no, el del día';
}

function hoyIso() {
  return est?.hoy || new Date().toISOString().slice(0, 10);
}

function limpiarForm() {
  const f = $('#f-ingreso');
  editando = null;
  const cat = f.categoria.value;
  const cta = f.cuenta.value;
  f.reset();
  f.fecha.value = hoyIso();
  f.periodo.value = hoyIso().slice(0, 7);
  if (cat) f.categoria.value = cat;
  if (cta) { f.cuenta.value = cta; f.moneda.value = cuentaDe(cta)?.moneda || 'ARS'; }
  $('#form-titulo').textContent = 'Cargar un ingreso';
  $('#btn-guardar').textContent = 'Guardar ingreso';
  $('#btn-cancelar').hidden = true;
  ajustarTc();
  document.querySelectorAll('#t-ingresos tr.editando').forEach((tr) => tr.classList.remove('editando'));
}

function editarIngreso(id) {
  const i = ingresos.find((x) => x.id === id);
  if (!i) return;
  const f = $('#f-ingreso');
  editando = id;
  f.fecha.value = i.fecha;
  f.periodo.value = i.periodo;
  f.categoria.value = i.categoria;
  f.cuenta.value = i.cuenta || '';
  f.moneda.value = i.moneda;
  f.monto.value = num(i.monto, 2);
  f.tipoCambio.value = i.tipoCambio ? num(i.tipoCambio, 2) : '';
  f.nota.value = i.nota || '';
  $('#form-titulo').textContent = 'Editar ingreso';
  $('#btn-guardar').textContent = 'Guardar cambios';
  $('#btn-cancelar').hidden = false;
  ajustarTc();
  renderIngresos();
  f.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function renderIngresos() {
  const anios = [...new Set(ingresos.map((i) => i.periodo.slice(0, 4)))].sort().reverse();
  const sel = $('#f-anio');
  if (prefs.anio && !anios.includes(prefs.anio)) prefs.anio = '';
  sel.innerHTML = '<option value="">Todos</option>' + anios.map((a) => `<option ${a === prefs.anio ? 'selected' : ''}>${a}</option>`).join('');
  const lista = ingresos.filter((i) => !prefs.anio || i.periodo.startsWith(prefs.anio));
  $('#sub-lista').textContent = ingresos.length
    ? `${lista.length} de ${ingresos.length} ingresos · del más nuevo al más viejo`
    : 'Todavía no cargaste ingresos';
  $('#t-ingresos tbody').innerHTML = lista.map((i) => {
    const c = catDe(i.categoria);
    const tc = i.tipoCambio ? ` <span class="muted small" title="Tipo de cambio cargado">· TC ${num(i.tipoCambio, 2)}</span>` : '';
    return `<tr class="${i.id === editando ? 'editando' : ''}">
      <td>${fecha(i.fecha)}</td>
      <td>${mesLabel(i.periodo)}</td>
      <td><span class="sw" style="background:${esc(c?.color || '#888')}"></span>${esc(c?.nombre || '—')}</td>
      <td>${esc(cuentaDe(i.cuenta)?.nombre || '—')}</td>
      <td class="num">${plata(i.monto, i.moneda, 2)}${tc}</td>
      <td class="nota-c" title="${esc(i.nota)}">${esc(i.nota)}</td>
      <td class="acc"><button class="btn link" data-editar="${esc(i.id)}">Editar</button><button class="btn link borrar" data-borrar-ingreso="${esc(i.id)}">Borrar</button></td>
    </tr>`;
  }).join('') || '<tr><td colspan="7" class="muted">Sin ingresos.</td></tr>';
}

async function guardarIngreso(e) {
  e.preventDefault();
  const f = e.target;
  const body = Object.fromEntries(new FormData(f));
  const btn = $('#btn-guardar');
  btn.disabled = true;
  try {
    const r = await api(editando ? `api/ingresos/${editando}` : 'api/ingresos', { method: editando ? 'PUT' : 'POST', body: JSON.stringify(body) });
    est = { ...est, ...r };
    limpiarForm();
    await Promise.all([loadIngresos(), loadPanel()]);
    renderConfig();
    toast('Ingreso guardado');
  } catch (err) {
    toast(err.message, true);
  } finally {
    btn.disabled = false;
  }
}

// ---------------- Configuration ----------------

const TIPOS = { banco: 'Banco', billetera: 'Billetera virtual', efectivo: 'Efectivo', broker: 'Broker / inversiones', otra: 'Otra' };
const COTIZ = { base: 'Base (pesos)', dolar: 'Dólar del panel', manual: 'Manual en cada ingreso' };

function renderConfig() {
  const acc = (tipo, id, usos) => `<td class="acc"><button class="btn link" data-editar-${tipo}="${esc(id)}">Editar</button>${usos ? '' : `<button class="btn link borrar" data-borrar-${tipo}="${esc(id)}">Borrar</button>`}</td>`;
  $('#t-categorias tbody').innerHTML = est.categorias.map((c) => `<tr><td><span class="sw" style="background:${esc(c.color)}"></span>${esc(c.nombre)}</td><td class="num">${c.usos}</td>${acc('categoria', c.id, c.usos)}</tr>`).join('');
  $('#t-cuentas tbody').innerHTML = est.cuentas.map((c) => `<tr><td>${esc(c.nombre)}</td><td>${esc(TIPOS[c.tipo] || c.tipo)}</td><td>${esc(c.moneda)}</td><td class="num">${c.usos}</td>${acc('cuenta', c.id, c.usos)}</tr>`).join('')
    || '<tr><td colspan="5" class="muted">Sin cuentas.</td></tr>';
  $('#t-monedas tbody').innerHTML = est.monedas.map((m) => `<tr><td>${esc(m.codigo)}</td><td>${esc(m.nombre)}</td><td>${esc(m.simbolo)}</td><td>${esc(COTIZ[m.cotizacion] || m.cotizacion)}</td>${acc('moneda', m.codigo, ['ARS', 'USD'].includes(m.codigo))}</tr>`).join('');
}

// Generic dialog: fields [{name, label, type, value, options}], onOk(values) may throw
function dialogo({ titulo, texto = '', campos = [], ok = 'Guardar', peligro = false, onOk }) {
  const d = $('#dlg');
  $('#dlg-titulo').textContent = titulo;
  $('#dlg-texto').textContent = texto;
  $('#dlg-texto').hidden = !texto;
  $('#dlg-error').hidden = true;
  $('#dlg-ok').textContent = ok;
  $('#dlg-ok').style.background = peligro ? css('--critical') : '';
  $('#dlg-ok').style.borderColor = peligro ? css('--critical') : '';
  $('#dlg-campos').innerHTML = campos.map((c) => {
    const input = c.options
      ? `<select name="${c.name}">${Object.entries(c.options).map(([v, n]) => `<option value="${esc(v)}" ${v === c.value ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select>`
      : `<input name="${c.name}" type="${c.type || 'text'}" value="${esc(c.value ?? '')}" ${c.required ? 'required' : ''} ${c.max ? `maxlength="${c.max}"` : ''}>`;
    return `<label>${esc(c.label)} ${input}</label>`;
  }).join('');
  d.onSubmitOk = onOk;
  d.showModal();
  d.querySelector('input,select')?.focus();
}

$('#dlg-cancelar').addEventListener('click', () => $('#dlg').close());
$('#dlg-form').addEventListener('submit', async (e) => {
  const d = $('#dlg');
  e.preventDefault();
  const vals = Object.fromEntries(new FormData(e.target));
  const btn = $('#dlg-ok');
  btn.disabled = true;
  try {
    await d.onSubmitOk(vals);
    d.close();
  } catch (err) {
    $('#dlg-error').textContent = err.message;
    $('#dlg-error').hidden = false;
  } finally {
    btn.disabled = false;
  }
});

async function aplicar(path, method, body) {
  const r = await api(path, { method, body: body ? JSON.stringify(body) : undefined });
  est = { ...est, ...r };
  renderFiltros();
  renderConfig();
  llenarSelects();
  await Promise.all([loadPanel(), loadIngresos()]);
  return r;
}

const EDITORES = {
  categoria: (c) => dialogo({
    titulo: c ? 'Editar categoría' : 'Nueva categoría',
    campos: [
      { name: 'nombre', label: 'Nombre', value: c?.nombre, required: true, max: 60 },
      { name: 'color', label: 'Color en los gráficos', type: 'color', value: c?.color || '#1a9e75' },
    ],
    onOk: (v) => aplicar(c ? `api/categorias/${c.id}` : 'api/categorias', c ? 'PUT' : 'POST', v),
  }),
  cuenta: (c) => dialogo({
    titulo: c ? 'Editar cuenta' : 'Nueva cuenta',
    campos: [
      { name: 'nombre', label: 'Nombre', value: c?.nombre, required: true, max: 60 },
      { name: 'tipo', label: 'Tipo', value: c?.tipo || 'banco', options: TIPOS },
      { name: 'moneda', label: 'Moneda', value: c?.moneda || 'ARS', options: Object.fromEntries(est.monedas.map((m) => [m.codigo, `${m.codigo} · ${m.nombre}`])) },
    ],
    onOk: (v) => aplicar(c ? `api/cuentas/${c.id}` : 'api/cuentas', c ? 'PUT' : 'POST', v),
  }),
  moneda: (m) => dialogo({
    titulo: m ? `Editar ${m.codigo}` : 'Nueva moneda',
    texto: m ? '' : 'Para monedas que no son el peso ni el dólar, cada ingreso lleva su tipo de cambio en pesos.',
    campos: [
      ...(m ? [] : [{ name: 'codigo', label: 'Código (3 letras, como EUR)', required: true, max: 5 }]),
      { name: 'nombre', label: 'Nombre', value: m?.nombre, required: true, max: 60 },
      { name: 'simbolo', label: 'Símbolo', value: m?.simbolo, required: true, max: 6 },
    ],
    onOk: (v) => aplicar(m ? `api/monedas/${m.codigo}` : 'api/monedas', m ? 'PUT' : 'POST', v),
  }),
};

function confirmarBorrado(titulo, texto, path) {
  dialogo({ titulo, texto, ok: 'Borrar', peligro: true, onOk: async () => { await aplicar(path, 'DELETE'); toast('Borrado'); } });
}

// ---------------- Misc ----------------

let toastTimer = null;
function toast(msg, error = false) {
  let t = $('#toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.setAttribute('role', 'status');
    document.body.append(t);
  }
  t.textContent = msg;
  t.className = error ? 'aviso error' : 'aviso';
  t.style.cssText = 'position:fixed;left:50%;bottom:24px;transform:translateX(-50%);z-index:20;box-shadow:var(--shadow);max-width:min(92vw,520px)';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.remove(), error ? 8000 : 2500);
}

async function subirArchivo(input, path, tipo, exito) {
  const file = input.files[0];
  input.value = '';
  if (!file) return;
  try {
    const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': tipo }, body: file });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
    toast(exito(body.resultado));
    await loadAll();
  } catch (err) {
    toast(err.message, true);
  }
}

// ---------------- Events ----------------

document.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  if (t.dataset.vista) return mostrarVista(t.dataset.vista);
  if (t.dataset.cat) {
    const all = est.categorias.map((c) => c.id);
    let sel = new Set(prefs.cats || all);
    if (t.dataset.cat === '*') sel = sel.size === all.length ? new Set() : new Set(all);
    else if (sel.has(t.dataset.cat)) sel.delete(t.dataset.cat); else sel.add(t.dataset.cat);
    prefs.cats = sel.size === all.length ? null : [...sel];
    savePrefs();
    renderFiltros();
    return loadPanel();
  }
  const seg = t.closest('.seg');
  if (seg && t.dataset.v != null) {
    const key = { 'f-meses': 'meses', 'f-dolar': 'dolar', 'f-comp': 'comp' }[seg.id];
    if (!key) return;
    prefs[key] = t.dataset.v;
    if (key === 'meses' && t.dataset.v === 'rango' && !prefs.desde && pan) Object.assign(prefs, { desde: pan.desde, hasta: pan.hasta });
    savePrefs();
    setSeg(`#${seg.id}`, t.dataset.v);
    if (key === 'meses') renderRango();
    return key === 'comp' ? renderPanel() : loadPanel();
  }
  if (t.dataset.editar) return editarIngreso(t.dataset.editar);
  if (t.dataset.borrarIngreso) {
    const i = ingresos.find((x) => x.id === t.dataset.borrarIngreso);
    return confirmarBorrado('¿Borrar este ingreso?', `${catDe(i.categoria)?.nombre || ''} de ${mesLabel(i.periodo)}: ${plata(i.monto, i.moneda, 2)}. No se puede deshacer.`, `api/ingresos/${i.id}`);
  }
  if (t.dataset.nuevo) return EDITORES[t.dataset.nuevo]();
  for (const tipo of ['categoria', 'cuenta', 'moneda']) {
    const ed = t.dataset[`editar${tipo[0].toUpperCase()}${tipo.slice(1)}`];
    const bo = t.dataset[`borrar${tipo[0].toUpperCase()}${tipo.slice(1)}`];
    const lista = { categoria: est.categorias, cuenta: est.cuentas, moneda: est.monedas }[tipo];
    const item = (id) => lista.find((x) => (x.id || x.codigo) === id);
    if (ed) return EDITORES[tipo](item(ed));
    if (bo) {
      const x = item(bo);
      const path = { categoria: 'categorias', cuenta: 'cuentas', moneda: 'monedas' }[tipo];
      return confirmarBorrado(`¿Borrar ${x.nombre}?`, 'No se puede deshacer.', `api/${path}/${encodeURIComponent(bo)}`);
    }
  }
});

$('#btn-actualizar').addEventListener('click', async () => {
  $('#btn-actualizar').disabled = true;
  $('#sync-text').textContent = 'Actualizando indicadores…';
  try {
    await api('api/indicadores', { method: 'POST' });
    await loadAll();
  } catch (err) {
    toast(err.message, true);
    $('#btn-actualizar').disabled = false;
  }
});

$('#f-ingreso').addEventListener('submit', guardarIngreso);
$('#btn-cancelar').addEventListener('click', limpiarForm);
$('#f-ingreso').moneda.addEventListener('change', ajustarTc);
$('#f-ingreso').cuenta.addEventListener('change', (e) => {
  const c = cuentaDe(e.target.value);
  if (c) { e.target.form.moneda.value = c.moneda; ajustarTc(); }
});
// The month a payment belongs to: by default the month of the payment date
$('#f-ingreso').fecha.addEventListener('change', (e) => {
  if (!editando && /^\d{4}-\d{2}/.test(e.target.value)) e.target.form.periodo.value = e.target.value.slice(0, 7);
});
for (const id of ['desde', 'hasta']) {
  $(`#f-${id}`).addEventListener('change', (e) => {
    if (!/^\d{4}-\d{2}$/.test(e.target.value)) return;
    prefs[id] = e.target.value;
    savePrefs();
    loadPanel();
  });
}
$('#f-anio').addEventListener('change', (e) => { prefs.anio = e.target.value; savePrefs(); renderIngresos(); });
$('#btn-importar').addEventListener('click', () => $('#in-csv').click());
$('#in-csv').addEventListener('change', (e) => subirArchivo(e.target, 'api/importar', 'text/csv',
  (r) => `Se importaron ${r.importados} ingresos${r.creadas ? ` y se crearon ${r.creadas} categorías o cuentas` : ''}`));
$('#btn-restaurar').addEventListener('click', () => dialogo({
  titulo: '¿Restaurar un backup?',
  texto: 'Reemplaza todos los datos actuales por los del .zip. Antes se guarda una copia de seguridad de lo que hay ahora.',
  ok: 'Elegir archivo…',
  onOk: async () => $('#in-zip').click(),
}));
$('#in-zip').addEventListener('change', (e) => subirArchivo(e.target, 'api/backup', 'application/zip', (r) => `Backup restaurado: ${r.ingresos} ingresos`));

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => pan && prefs.vista === 'panel' && drawCharts());
document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(); });
setInterval(() => { if (!document.hidden) loadAll(); }, 15 * 60 * 1000);

mostrarVista(prefs.vista);
loadAll();
