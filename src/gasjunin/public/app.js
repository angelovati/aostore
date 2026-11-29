/* global Chart */
'use strict';

const $ = (s) => document.querySelector(s);
const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const ars0 = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const num = (v, d = 2) => (v == null ? '—' : v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v) => (v == null ? '—' : ars.format(v));
const fecha = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const pct = (a, b) => (a == null || !b ? null : ((a - b) / b) * 100);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const SITUACION = {
  pagada: ['✓', 'Pagada'],
  'pagada-provisoria': ['◷', 'Pagada (a confirmar)'],
  pendiente: ['●', 'Pendiente'],
  vencida: ['!', 'Vencida'],
};
const badge = (s) => `<span class="badge ${s}"><span aria-hidden="true">${SITUACION[s][0]}</span>${SITUACION[s][1]}</span>`;

let state = null;
let charts = [];
let seleccion = null;

async function api(path, opts = {}) {
  const res = await fetch(path, { headers: { 'Content-Type': 'application/json' }, ...opts });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  return body;
}

async function load() {
  state = await api('api/estado');
  render();
  if (state.revisando) setTimeout(load, 4000);
}

// "2026/04" -> "4° bim. 2026"
function bimLabel(clave) {
  const [y, b] = clave.split('/');
  return `${Number(b)}° bim. ${y}`;
}

// One entry per two-month period: the two monthly bills of a period share its data
function periodos(facturas) {
  const map = new Map();
  for (const f of [...facturas].reverse()) {
    const c = f.consumo;
    if (!c || !c.periodoClave) continue;
    map.set(c.periodoClave, {
      clave: c.periodoClave,
      consumo: c.consumo9300M3 ?? null,
      consumoTotal: c.consumoTotalM3 ?? null,
      precio: c.precioM3 ?? null,
      lectura: c.lecturaTipo,
      desde: c.lecturaAnteriorFecha,
      hasta: c.lecturaActualFecha,
    });
  }
  // Earlier periods only known from the history printed on the newest bill
  const ultima = facturas.find((f) => f.consumo && f.consumo.historial);
  if (ultima) {
    for (const [clave, m3] of Object.entries(ultima.consumo.historial)) {
      if (!map.has(clave)) map.set(clave, { clave, consumo: m3, precio: null, soloHistorial: true });
    }
  }
  return [...map.values()].sort((a, b) => a.clave.localeCompare(b.clave));
}

function css(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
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
      legend: { display: false, labels: { color: ink, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } },
      tooltip: {
        backgroundColor: css('--surface'),
        titleColor: css('--text'),
        bodyColor: css('--text-2'),
        borderColor: css('--border'),
        borderWidth: 1,
        padding: 10,
        cornerRadius: 8,
        displayColors: true,
        boxPadding: 4,
      },
    },
    scales: {
      x: { grid: { display: false }, border: { color: grid }, ticks: { color: ink, maxRotation: 0, autoSkip: true } },
      y: {
        beginAtZero: true,
        grid: { color: grid },
        border: { display: false },
        ticks: { color: ink, callback: yFormat, maxTicksLimit: 6 },
      },
    },
  };
}

function drawCharts(facturas) {
  charts.forEach((c) => c.destroy());
  charts = [];
  if (typeof Chart === 'undefined') return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const s1 = css('--series-1');
  const s2 = css('--series-2');
  const per = periodos(facturas);

  // Consumption per period
  const oc = baseOptions((v) => `${num(v, 0)} m³`);
  oc.plugins.tooltip.callbacks = {
    label: (ctx) => {
      const p = per[ctx.dataIndex];
      const extra = p.soloHistorial ? ' (historial de la factura)' : p.lectura ? `, lectura ${p.lectura}` : '';
      return ` ${num(ctx.parsed.y)} m³${extra}`;
    },
  };
  charts.push(new Chart($('#ch-consumo'), {
    type: 'bar',
    data: {
      labels: per.map((p) => bimLabel(p.clave)),
      datasets: [{ label: 'Consumo (m³)', data: per.map((p) => p.consumo), backgroundColor: s1, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 }],
    },
    options: oc,
  }));

  // Price per m3
  const pp = per.filter((p) => p.precio != null);
  const op = baseOptions((v) => ars0.format(v));
  op.scales.y.beginAtZero = false;
  op.plugins.tooltip.callbacks = {
    label: (ctx) => {
      const prev = ctx.dataIndex > 0 ? pp[ctx.dataIndex - 1].precio : null;
      const d = pct(ctx.parsed.y, prev);
      return ` ${money(ctx.parsed.y)} por m³${d == null ? '' : ` (${d >= 0 ? '+' : ''}${num(d, 1)} %)`}`;
    },
  };
  charts.push(new Chart($('#ch-precio'), {
    type: 'line',
    data: {
      labels: pp.map((p) => bimLabel(p.clave)),
      datasets: [{
        label: '$/m³', data: pp.map((p) => p.precio), borderColor: s1, backgroundColor: s1, borderWidth: 2,
        pointRadius: 5, pointHoverRadius: 7, pointBorderColor: css('--surface'), pointBorderWidth: 2, tension: 0.25,
      }],
    },
    options: op,
  }));

  // Amount per bill (paid vs still unpaid)
  const fs = [...facturas].reverse();
  const oi = baseOptions((v) => ars0.format(v));
  oi.plugins.legend.display = true;
  oi.plugins.legend.position = 'top';
  oi.plugins.legend.align = 'end';
  oi.scales.x.stacked = true;
  oi.plugins.tooltip.callbacks = {
    title: (items) => `Factura ${fs[items[0].dataIndex].nro}`,
    label: (ctx) => (ctx.parsed.y == null ? null : ` ${ctx.dataset.label}: ${money(ctx.parsed.y)}`),
  };
  oi.plugins.tooltip.filter = (item) => item.parsed.y != null;
  const mes = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('es-AR', { month: 'short', year: '2-digit' });
  charts.push(new Chart($('#ch-importe'), {
    type: 'bar',
    data: {
      labels: fs.map((f) => mes(f.emision)),
      datasets: [
        { label: 'Pagada', data: fs.map((f) => (f.situacion === 'pagada' ? f.importe : null)), backgroundColor: s1, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 },
        { label: 'Sin pagar', data: fs.map((f) => (f.situacion !== 'pagada' ? f.importe : null)), backgroundColor: s2, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 },
      ],
    },
    options: oi,
  }));
}

function renderAvisos() {
  const out = [];
  const { config, sync, facturas } = state;
  if (!config.credenciales) {
    out.push(['error', '<strong>Faltan las credenciales.</strong> Configurá las variables <code>USR</code> (e-mail de la Oficina Virtual) y <code>PWD</code> (contraseña) de la app y reiniciala.']);
  } else if (sync.ultima && !sync.ultima.ok) {
    const cred = sync.ultima.errorCredenciales ? ' Revisá <code>USR</code> y <code>PWD</code>.' : ' Se reintenta en una hora.';
    out.push(['error', `<strong>La última revisión falló</strong> (${fecha(sync.ultima.fin)}): ${esc(sync.ultima.error)}.${cred}`]);
  }
  for (const f of facturas) {
    if (f.pagoSinImputar) {
      out.push(['warn', `Marcaste la factura ${esc(f.nro)} como pagada el ${fecha(f.pagoProvisorio.fecha)}, pero la Oficina Virtual todavía no la muestra imputada.`]);
    }
    if (f.pdfError && !f.tienePdf) out.push(['warn', `Factura ${esc(f.nro)}: ${esc(f.pdfError)}. Se vuelve a intentar en la próxima revisión.`]);
  }
  $('#avisos').innerHTML = out.map(([k, h]) => `<div class="aviso ${k}">${h}</div>`).join('');
}

function renderPendiente() {
  const el = $('#pendiente');
  const impagas = state.facturas.filter((f) => f.situacion !== 'pagada');
  if (!impagas.length) {
    el.hidden = !state.facturas.length;
    el.className = 'pendiente provisoria';
    el.innerHTML = `<div><div class="etiqueta">Estado de cuenta</div><div class="monto">Al día</div><div class="meta">No hay facturas de gas sin pagar.</div></div>`;
    return;
  }
  const f = impagas[0];
  const dias = Math.round((Date.parse(f.vencimiento) - Date.parse(state.hoy)) / 864e5);
  const cuando = dias > 1 ? `vence en ${dias} días` : dias === 1 ? 'vence mañana' : dias === 0 ? 'vence hoy' : `venció hace ${-dias} días`;
  const otras = impagas.length > 1 ? ` · y ${impagas.length - 1} factura(s) más sin pagar` : '';
  el.hidden = false;
  el.className = `pendiente ${f.situacion === 'vencida' ? 'vencida' : ''} ${f.situacion === 'pagada-provisoria' ? 'provisoria' : ''}`;
  const prov = f.situacion === 'pagada-provisoria';
  el.innerHTML = `
    <div>
      <div class="etiqueta">${prov ? 'Pagada — esperando imputación' : 'Factura pendiente de pago'} ${badge(f.situacion)}</div>
      <div class="monto">${money(f.saldo)}</div>
      <div class="meta">Comprobante ${esc(f.nro)} · vencimiento ${fecha(f.vencimiento)} (${cuando})${f.consumo && f.consumo.periodo ? ` · período ${esc(f.consumo.periodo)}` : ''}${otras}</div>
      ${prov ? `<div class="meta small">Marcada como pagada el ${fecha(f.pagoProvisorio.fecha)}. Se confirma sola cuando la Oficina Virtual la muestre abonada.</div>` : ''}
    </div>
    <div class="acciones">
      ${f.tienePdf ? `<a class="btn" href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener">Ver factura</a>` : ''}
      ${prov ? `<button class="btn ghost" data-deshacer="${esc(f.nro)}">Deshacer</button>` : `<button class="btn primary" data-pagar="${esc(f.nro)}">Marcar como pagada</button>`}
    </div>`;
}

function renderKpis() {
  const per = periodos(state.facturas).filter((p) => !p.soloHistorial);
  const ult = per[per.length - 1];
  const ant = per[per.length - 2];
  const tiles = [];
  if (ult) {
    const dc = pct(ult.consumo, ant && ant.consumo);
    const dp = pct(ult.precio, ant && ant.precio);
    tiles.push(['Consumo último bimestre', `${num(ult.consumo, 0)} m³`, dc == null ? bimLabel(ult.clave) : `${dc >= 0 ? '+' : ''}${num(dc, 1)} % vs. bimestre anterior`]);
    tiles.push(['Precio del m³', money(ult.precio), dp == null ? bimLabel(ult.clave) : `${dp >= 0 ? '+' : ''}${num(dp, 1)} % vs. bimestre anterior`]);
  }
  const pagadas = state.facturas.filter((f) => f.situacion === 'pagada');
  tiles.push(['Pagado desde ' + fecha(state.config.desde).slice(3), money(pagadas.reduce((s, f) => s + (f.importe || 0), 0)), `${pagadas.length} factura(s)`]);
  const prox = state.facturas.find((f) => f.consumo && f.consumo.proximoVencimiento);
  if (prox) tiles.push(['Próximo vencimiento estimado', fecha(prox.consumo.proximoVencimiento), 'según la última factura']);
  $('#kpis').innerHTML = tiles.map(([k, v, d]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
}

function renderComposicion() {
  const f = state.facturas.find((x) => x.consumo && x.consumo.importeConsumo != null);
  if (!f) {
    $('#composicion').innerHTML = '<p class="muted">Sin datos todavía.</p>';
    $('#comp-sub').textContent = '';
    return;
  }
  const c = f.consumo;
  $('#comp-sub').textContent = `Factura ${f.nro} · ${c.m3Facturados} m³ × ${money(c.precioM3)}`;
  const base = (c.importeConsumo || 0) + (c.cargoFijo || 0) + (c.subsidioZonaFria || 0);
  const impuestos = c.totalVinculados != null ? c.totalVinculados - base : null;
  const rows = [
    ['Consumo', c.importeConsumo],
    ['Cargo fijo', c.cargoFijo],
    ['Subsidio zona fría', c.subsidioZonaFria],
    ['Impuestos y otros cargos del servicio', impuestos],
    ['Conceptos no vinculados (tasa municipal, imp. provincial)', c.totalNoVinculados],
  ].filter(([, v]) => v != null && Math.abs(v) >= 0.01);
  const max = Math.max(...rows.map(([, v]) => Math.abs(v)));
  $('#composicion').innerHTML = `<div class="comp">${rows.map(([k, v]) => `
      <div class="comp-row"><span>${k}</span><span class="num">${money(v)}</span>
      <div class="comp-bar ${v < 0 ? 'neg' : ''}"><span style="width:${(Math.abs(v) / max) * 100}%"></span></div></div>`).join('')}
    <div class="comp-total"><span>Total de la factura</span><span class="num">${money(f.importe)}</span></div></div>`;
}

function renderTabla() {
  const tb = $('#tabla tbody');
  if (!state.facturas.length) {
    tb.innerHTML = `<tr><td colspan="10" class="vacio muted">${state.config.credenciales ? 'Todavía no hay facturas. La primera revisión puede tardar un minuto.' : 'Configurá USR y PWD para empezar.'}</td></tr>`;
    return;
  }
  tb.innerHTML = state.facturas.map((f) => {
    const c = f.consumo || {};
    return `<tr data-nro="${esc(f.nro)}" class="${f.situacion !== 'pagada' ? 'destacada' : ''} ${seleccion === f.nro ? 'sel' : ''}">
      <td>${fecha(f.emision)}</td><td>${esc(f.nro)}</td><td>${esc(c.periodo || '—')}</td><td>${fecha(f.vencimiento)}</td>
      <td class="num">${money(f.importe)}</td><td class="num">${num(c.m3Facturados)}</td><td class="num">${c.precioM3 == null ? '—' : money(c.precioM3)}</td>
      <td>${esc(c.lecturaTipo || '—')}</td><td>${badge(f.situacion)}</td>
      <td>${f.tienePdf ? `<a href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener" class="btn link">PDF</a>` : ''}</td></tr>`;
  }).join('');
}

function renderDetalle() {
  const el = $('#detalle');
  const f = state.facturas.find((x) => x.nro === seleccion);
  if (!f) { el.hidden = true; return; }
  const c = f.consumo || {};
  const filas = [
    ['Factura', f.numeroFactura], ['Emisión', fecha(f.emision)], ['Vencimiento', fecha(f.vencimiento)],
    ['Pago', fecha(f.fechaPago)], ['Importe', money(f.importe)], ['Saldo', money(f.saldo)],
    ['Período', c.periodo], ['Categoría', c.categoria], ['Medidor', c.medidor],
    ['Lectura anterior', c.lecturaAnterior != null ? `${c.lecturaAnterior} (${fecha(c.lecturaAnteriorFecha)})` : '—'],
    ['Lectura actual', c.lecturaActual != null ? `${c.lecturaActual} (${fecha(c.lecturaActualFecha)}, ${c.lecturaTipo})` : '—'],
    ['Volumen registrado', c.volumenRegistrado != null ? `${num(c.volumenRegistrado, 0)} m³` : '—'],
    ['Consumo corregido', c.consumoTotalM3 != null ? `${num(c.consumoTotalM3)} m³` : '—'],
    ['Consumo a 9300 kcal', c.consumo9300M3 != null ? `${num(c.consumo9300M3)} m³` : '—'],
    ['Poder calorífico', c.poderCalorifico != null ? `${num(c.poderCalorifico, 0)} kcal/m³` : '—'],
    ['m³ de esta cuota', num(c.m3Facturados)], ['Precio del m³', c.precioM3 == null ? '—' : money(c.precioM3)],
    ['Importe consumo', money(c.importeConsumo)], ['Cargo fijo', money(c.cargoFijo)],
    ['Subsidio zona fría', money(c.subsidioZonaFria)], ['Total vinculados al servicio', money(c.totalVinculados)],
    ['Intereses por mora', c.interesesMora ? 'Sí' : 'No'], ['Tarifa social', c.tarifaSocial ? 'Sí' : 'No'],
  ];
  el.hidden = false;
  el.innerHTML = `<div class="det-head"><h2>Factura ${esc(f.nro)} ${badge(f.situacion)}</h2>
    <div>${f.tienePdf ? `<a class="btn" href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener">Abrir PDF</a>` : ''}
    <button class="btn ghost" id="cerrar-det">Cerrar</button></div></div>
    ${f.consumo ? '' : '<p class="muted">Todavía no se leyó el PDF de esta factura.</p>'}
    <dl class="det-grid">${filas.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v ?? '—')}</dd></div>`).join('')}</dl>`;
  $('#cerrar-det').onclick = () => { seleccion = null; renderTabla(); renderDetalle(); };
}

function renderSync() {
  const { sync, revisando, config } = state;
  const t = revisando ? 'Revisando la Oficina Virtual…'
    : sync.ultimaExitosa ? `Última revisión: ${new Date(sync.ultimaExitosa).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })} · todos los días a las ${config.horaRevision} h`
    : 'Sin revisiones todavía';
  $('#sync-text').textContent = t;
  $('#btn-revisar').disabled = revisando || !config.credenciales;
  $('#sub').textContent = config.usuario ? `Cuenta ${config.usuario}` : 'Facturas de Grupo Servicios Junín';
}

function render() {
  renderSync();
  renderAvisos();
  renderPendiente();
  renderKpis();
  renderComposicion();
  renderTabla();
  renderDetalle();
  drawCharts(state.facturas);
}

// Events
$('#btn-revisar').onclick = async () => {
  $('#btn-revisar').disabled = true;
  $('#sync-text').textContent = 'Revisando la Oficina Virtual…';
  try {
    state = await api('api/revisar', { method: 'POST' });
  } catch (err) {
    alert(err.message);
  }
  load();
};

document.addEventListener('click', async (e) => {
  const pagar = e.target.closest('[data-pagar]');
  const deshacer = e.target.closest('[data-deshacer]');
  const fila = e.target.closest('tbody tr[data-nro]');
  if (pagar) {
    const nro = pagar.dataset.pagar;
    $('#dlg-texto').textContent = `Factura ${nro}`;
    $('#dlg-fecha').value = state.hoy;
    $('#dlg-fecha').max = state.hoy;
    $('#dlg-pago').dataset.nro = nro;
    $('#dlg-pago').showModal();
  } else if (deshacer) {
    state = await api(`api/facturas/${deshacer.dataset.deshacer}/pago`, { method: 'DELETE' });
    render();
  } else if (fila && !e.target.closest('a')) {
    seleccion = seleccion === fila.dataset.nro ? null : fila.dataset.nro;
    renderTabla();
    renderDetalle();
    if (seleccion) $('#detalle').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }
});

$('#dlg-pago').addEventListener('close', async () => {
  const dlg = $('#dlg-pago');
  if (dlg.returnValue !== 'ok') return;
  try {
    state = await api(`api/facturas/${dlg.dataset.nro}/pago`, { method: 'POST', body: JSON.stringify({ fecha: $('#dlg-fecha').value }) });
    render();
  } catch (err) {
    alert(err.message);
  }
});

$('#btn-restaurar').onclick = () => $('#file-restaurar').click();
$('#file-restaurar').onchange = async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  const ok = confirm(`¿Restaurar el backup "${file.name}"?\n\nSe reemplazan todas las facturas, los pagos marcados a mano y los PDF por los del backup. `
    + 'Antes se guarda una copia de los datos actuales en la carpeta "respaldos" de la app.');
  if (!ok) return;
  try {
    const res = await fetch('api/backup', { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: file });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
    state = body;
    seleccion = null;
    render();
    alert(`Backup restaurado: ${body.restaurado.facturas} facturas y ${body.restaurado.pdfs} PDF.`);
  } catch (err) {
    alert(`No se pudo restaurar: ${err.message}`);
  }
};

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state && drawCharts(state.facturas));

load().catch((err) => {
  $('#sync-text').textContent = `No se pudo cargar: ${err.message}`;
});
setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 5 * 60 * 1000);
