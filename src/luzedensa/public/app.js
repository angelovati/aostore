/* global Chart */
'use strict';

const $ = (s) => document.querySelector(s);
const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', minimumFractionDigits: 2 });
const ars0 = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const num = (v, d = 2) => (v == null ? '—' : v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v) => (v == null ? '—' : ars.format(v));
const fecha = (iso) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '—');
const pct = (a, b) => (a == null || !b ? null : ((a - b) / b) * 100);
const signo = (d) => { const r = Math.round(d * 10) / 10 || 0; return `${r > 0 ? '+' : ''}${num(r, 1)} %`; };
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

// "2026-07" -> "jul 2026"
function mesLabel(p) {
  if (!p) return '—';
  const [y, m] = p.split('-');
  const nombre = new Date(Number(y), Number(m) - 1, 15).toLocaleDateString('es-AR', { month: 'short' }).replace('.', '');
  return `${nombre} ${y}`;
}

// One entry per monthly bill (the newest last), with what its PDF says
function periodos(facturas) {
  return [...facturas]
    .filter((f) => f.periodo || (f.consumo && f.consumo.periodo))
    .map((f) => {
      const c = f.consumo || {};
      const kwh = c.consumoTotalKwh ?? f.kwhGrilla ?? null;
      return {
        clave: c.periodo || f.periodo,
        nro: f.nro,
        consumo: kwh,
        dias: c.dias ?? null,
        porDia: kwh != null && c.dias ? kwh / c.dias : null,
        precio: c.precioKwh ?? null,
        precioNeto: c.precioKwhNeto ?? null,
        lectura: c.lecturaTipo,
        desde: c.lecturaAnteriorFecha || f.periodoDesde,
        hasta: c.lecturaActualFecha || f.periodoHasta,
      };
    })
    .sort((a, b) => a.clave.localeCompare(b.clave));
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

  // Consumption per month
  const oc = baseOptions((v) => `${num(v, 0)} kWh`);
  oc.plugins.tooltip.callbacks = {
    title: (items) => {
      const p = per[items[0].dataIndex];
      return `${mesLabel(p.clave)}${p.desde && p.hasta ? ` · ${fecha(p.desde)} al ${fecha(p.hasta)}` : ''}`;
    },
    label: (ctx) => {
      const p = per[ctx.dataIndex];
      const dia = p.porDia != null ? `, ${num(p.porDia, 1)} kWh/día` : '';
      return ` ${num(ctx.parsed.y, 0)} kWh${dia}${p.lectura ? `, lectura ${p.lectura}` : ''}`;
    },
  };
  charts.push(new Chart($('#ch-consumo'), {
    type: 'bar',
    data: {
      labels: per.map((p) => mesLabel(p.clave)),
      datasets: [{ label: 'Consumo (kWh)', data: per.map((p) => p.consumo), backgroundColor: s1, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 36 }],
    },
    options: oc,
  }));

  // Price per kWh, before and after the subsidy
  const pp = per.filter((p) => p.precio != null);
  const op = baseOptions((v) => ars0.format(v));
  op.scales.y.beginAtZero = false;
  op.plugins.legend.display = pp.some((p) => p.precioNeto != null);
  op.plugins.legend.position = 'top';
  op.plugins.legend.align = 'end';
  op.plugins.tooltip.callbacks = {
    label: (ctx) => {
      const key = ctx.datasetIndex === 0 ? 'precio' : 'precioNeto';
      const prev = ctx.dataIndex > 0 ? pp[ctx.dataIndex - 1][key] : null;
      const d = pct(ctx.parsed.y, prev);
      return ` ${ctx.dataset.label}: ${money(ctx.parsed.y)} por kWh${d == null ? '' : ` (${signo(d)})`}`;
    },
  };
  const linea = (label, data, color, dash) => ({
    label, data, borderColor: color, backgroundColor: color, borderWidth: 2, borderDash: dash,
    pointRadius: 5, pointHoverRadius: 7, pointBorderColor: css('--surface'), pointBorderWidth: 2, tension: 0.25,
  });
  charts.push(new Chart($('#ch-precio'), {
    type: 'line',
    data: {
      labels: pp.map((p) => mesLabel(p.clave)),
      datasets: [
        linea('Sin subsidio', pp.map((p) => p.precio), s1, []),
        ...(op.plugins.legend.display ? [linea('Con subsidio', pp.map((p) => p.precioNeto), s2, [5, 4])] : []),
      ],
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
  charts.push(new Chart($('#ch-importe'), {
    type: 'bar',
    data: {
      labels: fs.map((f) => mesLabel((f.consumo && f.consumo.periodo) || f.periodo)),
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
    out.push(['error', '<strong>Faltan las credenciales.</strong> Configurá las variables <code>USR</code> (e-mail de la Oficina Virtual de EDENSA) y <code>PWD</code> (contraseña) de la app y reiniciala.']);
  } else if (sync.ultima && !sync.ultima.ok) {
    const cred = sync.ultima.errorCredenciales ? ' Revisá <code>USR</code> y <code>PWD</code>.' : ' Se reintenta en una hora.';
    out.push(['error', `<strong>La última revisión falló</strong> (${fecha(sync.ultima.fin)}): ${esc(sync.ultima.error)}.${cred}`]);
  }
  for (const f of facturas) {
    if (f.pagoSinImputar) {
      out.push(['warn', `Marcaste la factura ${esc(f.nro)} como pagada el ${fecha(f.pagoProvisorio.fecha)}, pero la Oficina Virtual todavía no la muestra cobrada.`]);
    }
    if (f.pdfError && !f.tienePdf) out.push(['warn', `Factura ${esc(f.nro)}: ${esc(f.pdfError)}. Se vuelve a intentar en la próxima revisión.`]);
    if (f.consumo && f.consumo.lecturaTipo && f.consumo.lecturaTipo !== 'real' && f.situacion !== 'pagada') {
      out.push(['warn', `La factura ${esc(f.nro)} tiene lectura ${esc(f.consumo.lecturaTipo)}: el consumo no salió de leer el medidor.`]);
    }
  }
  $('#avisos').innerHTML = out.map(([k, h]) => `<div class="aviso ${k}">${h}</div>`).join('');
}

function renderPendiente() {
  const el = $('#pendiente');
  // The one that falls due first
  const impagas = state.facturas.filter((f) => f.situacion !== 'pagada')
    .sort((a, b) => (a.vencimiento || '').localeCompare(b.vencimiento || ''));
  if (!impagas.length) {
    el.hidden = !state.facturas.length;
    el.className = 'pendiente provisoria';
    el.innerHTML = `<div><div class="etiqueta">Estado de cuenta</div><div class="monto">Al día</div><div class="meta">No hay facturas de luz sin pagar.</div></div>`;
    return;
  }
  const f = impagas[0];
  const dias = Math.round((Date.parse(f.vencimiento) - Date.parse(state.hoy)) / 864e5);
  const cuando = dias > 1 ? `vence en ${dias} días` : dias === 1 ? 'vence mañana' : dias === 0 ? 'vence hoy' : `venció hace ${-dias} días`;
  const otras = impagas.length > 1
    ? ` · y ${impagas.length - 1} factura(s) más sin pagar (${impagas.slice(1).map((x) => `vence ${fecha(x.vencimiento)}`).join(', ')})`
    : '';
  const per = (f.consumo && f.consumo.periodo) || f.periodo;
  el.hidden = false;
  el.className = `pendiente ${f.situacion === 'vencida' ? 'vencida' : ''} ${f.situacion === 'pagada-provisoria' ? 'provisoria' : ''}`;
  const prov = f.situacion === 'pagada-provisoria';
  el.innerHTML = `
    <div>
      <div class="etiqueta">${prov ? 'Pagada — esperando que figure cobrada' : 'Factura pendiente de pago'} ${badge(f.situacion)}</div>
      <div class="monto">${money(f.aPagar ?? f.saldo)}</div>
      <div class="meta">Comprobante ${esc(f.nro)} · vencimiento ${fecha(f.vencimiento)} (${cuando})${per ? ` · período ${esc(mesLabel(per))}` : ''}${otras}</div>
      ${f.segundoVencimiento ? `<div class="meta small">2° vencimiento ${fecha(f.segundoVencimiento)}${f.importeConRecargo ? `: ${money(f.importeConRecargo)} con recargo` : ''}.</div>` : ''}
      ${prov ? `<div class="meta small">Marcada como pagada el ${fecha(f.pagoProvisorio.fecha)}. Se confirma sola cuando la Oficina Virtual la muestre cobrada.</div>` : ''}
    </div>
    <div class="acciones">
      ${f.tienePdf ? `<a class="btn" href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener">Ver factura</a>` : ''}
      ${prov ? `<button class="btn ghost" data-deshacer="${esc(f.nro)}">Deshacer</button>` : `<button class="btn primary" data-pagar="${esc(f.nro)}">Marcar como pagada</button>`}
    </div>`;
}

function renderKpis() {
  const per = periodos(state.facturas).filter((p) => p.consumo != null);
  const ult = per[per.length - 1];
  const ant = per[per.length - 2];
  const tiles = [];
  if (ult) {
    const dc = pct(ult.consumo, ant && ant.consumo);
    tiles.push(['Consumo último mes', `${num(ult.consumo, 0)} kWh`, dc == null ? mesLabel(ult.clave) : `${signo(dc)} vs. mes anterior`]);
    if (ult.porDia != null) {
      const dd = pct(ult.porDia, ant && ant.porDia);
      tiles.push(['Consumo diario', `${num(ult.porDia, 1)} kWh/día`, dd == null ? `${ult.dias} días de lectura` : `${signo(dd)} vs. mes anterior`]);
    }
    if (ult.precio != null) {
      const dp = pct(ult.precio, ant && ant.precio);
      tiles.push(['Precio del kWh', money(ult.precio), dp == null ? mesLabel(ult.clave) : `${signo(dp)} vs. mes anterior`]);
    }
  }
  const pagadas = state.facturas.filter((f) => f.situacion === 'pagada');
  tiles.push(['Pagado desde ' + fecha(state.config.desde).slice(3), money(pagadas.reduce((s, f) => s + (f.importe || 0), 0)), `${pagadas.length} factura(s)`]);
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
  $('#comp-sub').textContent = `Factura ${f.nro} · ${num(c.kwhFacturados, 0)} kWh × ${money(c.precioKwh)}`;
  const conocidos = (c.importeConsumo || 0) + (c.cargoFijo || 0) + (c.subsidio || 0) + (c.cargoTransicion || 0) + (c.importeInteresesMora || 0);
  const otros = c.totalVinculados != null ? c.totalVinculados - conocidos : null;
  const rows = [
    ['Energía consumida', c.importeConsumo],
    ['Cargo fijo', c.cargoFijo],
    ['Subsidio del Estado Nacional', c.subsidio],
    ['Cargo de transición tarifaria', c.cargoTransicion],
    ['Intereses por mora', c.importeInteresesMora],
    ['Otros cargos del servicio', otros],
    ['Impuestos y tasas (IVA, alumbrado, leyes provinciales)', c.impuestos],
    ['Cargos varios', c.cargosVarios],
  ].filter(([, v]) => v != null && Math.abs(v) >= 0.01);
  const max = Math.max(...rows.map(([, v]) => Math.abs(v)));
  $('#composicion').innerHTML = `<div class="comp">${rows.map(([k, v]) => `
      <div class="comp-row"><span>${k}</span><span class="num">${money(v)}</span>
      <div class="comp-bar ${v < 0 ? 'neg' : ''}"><span style="width:${(Math.abs(v) / max) * 100}%"></span></div></div>`).join('')}
    <div class="comp-total"><span>Total de la factura</span><span class="num">${money(c.totalAPagar ?? f.importe)}</span></div></div>`;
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
      <td>${fecha(f.emision)}</td><td>${esc(f.nro)}</td><td>${esc(mesLabel(c.periodo || f.periodo))}</td><td>${fecha(f.vencimiento)}</td>
      <td class="num">${money(f.importe)}</td><td class="num">${num(c.consumoTotalKwh ?? f.kwhGrilla, 0)}</td><td class="num">${c.precioKwh == null ? '—' : money(c.precioKwh)}</td>
      <td>${esc(c.lecturaTipo || '—')}</td><td>${badge(f.situacion)}</td>
      <td>${f.tienePdf ? `<a href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener" class="btn link">PDF</a>` : ''}</td></tr>`;
  }).join('');
}

function renderDetalle() {
  const el = $('#detalle');
  const f = state.facturas.find((x) => x.nro === seleccion);
  if (!f) { el.hidden = true; return; }
  const c = f.consumo || {};
  const kwh = (v) => (v == null ? '—' : `${num(v, 0)} kWh`);
  const filas = [
    ['Factura', f.numeroFactura], ['Emisión', fecha(f.emision)], ['Vencimiento', fecha(f.vencimiento)],
    ['2° vencimiento', f.segundoVencimiento ? `${fecha(f.segundoVencimiento)} (${money(f.importeConRecargo)})` : '—'],
    ['Pago', f.fechaPagoDetectada ? `visto pagado el ${fecha(f.fechaPagoDetectada)}` : '—'],
    ['Importe', money(f.importe)], ['Saldo', money(f.saldo)],
    ['Período', mesLabel(c.periodo || f.periodo)], ['Categoría', c.categoria], ['Medidor', c.medidor],
    ['Lectura anterior', c.lecturaAnterior != null ? `${c.lecturaAnterior} (${fecha(c.lecturaAnteriorFecha)})` : '—'],
    ['Lectura actual', c.lecturaActual != null ? `${c.lecturaActual} (${fecha(c.lecturaActualFecha)}, ${c.lecturaTipo})` : '—'],
    ['Días de lectura', c.dias], ['Consumo', kwh(c.consumoTotalKwh)],
    ['kWh facturados', kwh(c.kwhFacturados)], ['Precio del kWh', c.precioKwh == null ? '—' : money(c.precioKwh)],
    ['Precio con subsidio', c.precioKwhNeto == null ? '—' : money(c.precioKwhNeto)],
    ['Importe energía', money(c.importeConsumo)], ['Cargo fijo', money(c.cargoFijo)],
    ['Subsidio Estado Nacional', money(c.subsidio)], ['Cargo transición tarifaria', money(c.cargoTransicion)],
    ['Subtotal energía y conceptos', money(c.totalVinculados)], ['Impuestos y tasas', money(c.impuestos)],
    ['Cargos varios', money(c.cargosVarios)], ['Total a pagar', money(c.totalAPagar)],
    ['Intereses por mora', c.interesesMora ? `Sí (${money(c.importeInteresesMora)})` : 'No'],
    ['Gasto diario según la factura', money(c.gastoDiario)],
    ['Próxima factura vence', fecha(c.proximoVencimiento)],
  ];
  const tramos = (c.tramos || []).map((t) => `${t.concepto}: ${num(t.kwh, 0)} kWh × ${money(t.precio)} = ${money(t.importe)}`);
  el.hidden = false;
  el.innerHTML = `<div class="det-head"><h2>Factura ${esc(f.nro)} ${badge(f.situacion)}</h2>
    <div>${f.tienePdf ? `<a class="btn" href="pdf/${esc(f.nro)}.pdf" target="_blank" rel="noopener">Abrir PDF</a>` : ''}
    <button class="btn ghost" id="cerrar-det">Cerrar</button></div></div>
    ${f.consumo ? '' : '<p class="muted">Todavía no se leyó el PDF de esta factura.</p>'}
    <dl class="det-grid">${filas.map(([k, v]) => `<div><dt>${k}</dt><dd>${esc(v ?? '—')}</dd></div>`).join('')}</dl>
    ${tramos.length ? `<p class="muted small">Tramos de energía: ${tramos.map(esc).join(' · ')}</p>` : ''}`;
  $('#cerrar-det').onclick = () => { seleccion = null; renderTabla(); renderDetalle(); };
}

function renderSync() {
  const { sync, revisando, config, suministros } = state;
  const t = revisando ? 'Revisando la Oficina Virtual…'
    : sync.ultimaExitosa ? `Última revisión: ${new Date(sync.ultimaExitosa).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })} · todos los días a las ${config.horaRevision} h`
    : 'Sin revisiones todavía';
  $('#sync-text').textContent = t;
  $('#btn-revisar').disabled = revisando || !config.credenciales;
  const sum = Object.entries(suministros || {})[0];
  $('#sub').textContent = sum
    ? `Suministro ${sum[0]}${sum[1].direccion ? ` · ${sum[1].direccion}` : ''}`
    : config.usuario ? `Cuenta ${config.usuario}` : 'Facturas de electricidad de EDENSA';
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
