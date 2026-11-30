/* global Chart */
'use strict';

const $ = (s) => document.querySelector(s);
const ars = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const num = (v, d = 0) => (v == null ? '—' : v.toLocaleString('es-AR', { minimumFractionDigits: d, maximumFractionDigits: d }));
const money = (v) => (v == null ? '—' : ars.format(v));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const css = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();

const DINERO = {
  pesos: { nombre: 'total facturado', corto: 'Total facturado' },
  pesosEnergia: { nombre: 'solo la energía (consumo menos subsidios, sin cargos fijos ni impuestos)', corto: 'Solo energía' },
  pesosHoy: { nombre: 'a precios de hoy (el consumo de cada mes por la tarifa más reciente, sin el efecto de los aumentos)', corto: 'A precios de hoy' },
};
const UNIDAD = { gas: 'kWh eq.', luz: 'kWh' };

let state = null;
let dinero = localStorage.getItem('gasvsluz.dinero') || 'pesos';
if (!DINERO[dinero]) dinero = 'pesos';
let vistaExtras = localStorage.getItem('gasvsluz.extras') === 'kwh' ? 'kwh' : 'plata';
let precioHoy = { gas: null, luz: null };
let charts = [];

// "2026-07" -> "jul 26"
function mesLabel(m, largo = false) {
  const [y, mm] = m.split('-').map(Number);
  const nombre = new Date(y, mm - 1, 15).toLocaleDateString('es-AR', { month: largo ? 'long' : 'short' }).replace('.', '');
  return largo ? `${nombre} ${y}` : `${nombre} ${String(y).slice(2)}`;
}

async function load(forzar = false) {
  const res = await fetch(forzar ? 'api/actualizar' : 'api/datos', { method: forzar ? 'POST' : 'GET' });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Error ${res.status}`);
  state = body;
  preparar();
  render();
}

// "A precios de hoy": each month's consumption valued at the latest known price of each
// energy (total billed per kWh of the newest month that has it), so tariff increases do not
// hide the change in consumption.
function preparar() {
  for (const e of ['gas', 'luz']) {
    const ult = [...state.meses].reverse().find((m) => m[e].completo && m[e].conPesos && m[e].kwh);
    precioHoy[e] = ult ? { precio: ult[e].pesos / ult[e].kwh, mes: ult.mes } : null;
    for (const m of state.meses) {
      m[e].pesosHoy = precioHoy[e] && m[e].kwh != null ? m[e].kwh * precioHoy[e].precio : null;
    }
  }
}

// Months where both energies are fully known for what is being compared
function comparables(campo = dinero) {
  return state.meses.filter((m) => (campo === 'pesosHoy' || campo === 'kwh'
    ? m.gas.completo && m.luz.completo
    : m.comparable));
}

// What goes above each energy's cheapest month
function extras(campo) {
  const comp = comparables(campo);
  if (!comp.length) return { base: { gas: null, luz: null }, meses: [] };
  const base = { gas: Math.min(...comp.map((m) => m.gas[campo])), luz: Math.min(...comp.map((m) => m.luz[campo])) };
  return { base, meses: comp.map((m) => ({ mes: m.mes, gas: m.gas[campo] - base.gas, luz: m.luz[campo] - base.luz })) };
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
      legend: { display: true, position: 'top', align: 'end', labels: { color: ink, boxWidth: 12, boxHeight: 12, useBorderRadius: true, borderRadius: 3 } },
      tooltip: {
        backgroundColor: css('--surface'), titleColor: css('--text'), bodyColor: css('--text-2'),
        borderColor: css('--border'), borderWidth: 1, padding: 10, cornerRadius: 8, boxPadding: 4,
      },
    },
    scales: {
      x: { grid: { display: false }, border: { color: grid }, ticks: { color: ink, maxRotation: 0, autoSkip: true } },
      y: { beginAtZero: true, grid: { color: grid }, border: { display: false }, ticks: { color: ink, callback: yFormat, maxTicksLimit: 6 } },
    },
  };
}

const barra = (label, data, color, extra = {}) => ({ label, data, backgroundColor: color, borderRadius: 4, borderSkipped: 'start', maxBarThickness: 40, ...extra });

function drawCharts() {
  charts.forEach((c) => c.destroy());
  charts = [];
  if (typeof Chart === 'undefined') return;
  Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
  const gasC = css('--gas');
  const luzC = css('--luz');
  const comp = comparables();
  const labels = comp.map((m) => mesLabel(m.mes));
  const titulo = (items) => mesLabel(comp[items[0].dataIndex].mes, true);

  // 1. Extra over each energy's cheapest month, in money or in kWh
  const campoEx = vistaExtras === 'kwh' ? 'kwh' : dinero;
  const ex = extras(campoEx);
  const fmtEx = (v, e) => (campoEx === 'kwh' ? `${num(v)} ${e ? UNIDAD[e] : 'kWh'}` : money(v));
  const oe = baseOptions((v) => fmtEx(v));
  oe.plugins.tooltip.callbacks = {
    title: (items) => mesLabel(ex.meses[items[0].dataIndex].mes, true),
    label: (ctx) => ` ${ctx.dataset.label}: ${fmtEx(ctx.parsed.y, ctx.datasetIndex === 0 ? 'gas' : 'luz')} más que su mes más bajo`,
  };
  charts.push(new Chart($('#ch-extras'), {
    type: 'bar',
    data: {
      labels: ex.meses.map((m) => mesLabel(m.mes)),
      datasets: [
        barra('Gas por encima de su base', ex.meses.map((m) => m.gas), gasC),
        barra('Luz por encima de su base', ex.meses.map((m) => m.luz), luzC),
      ],
    },
    options: oe,
  }));

  // 2. Money per month, stacked, with the household total
  const og = baseOptions((v) => money(v));
  og.scales.x.stacked = true;
  og.scales.y.stacked = true;
  og.plugins.tooltip.callbacks = {
    title: titulo,
    label: (ctx) => ` ${ctx.dataset.label}: ${money(ctx.parsed.y)}`,
    footer: (items) => `Total: ${money(comp[items[0].dataIndex].gas[dinero] + comp[items[0].dataIndex].luz[dinero])}`,
  };
  charts.push(new Chart($('#ch-gasto'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        barra('Gas', comp.map((m) => m.gas[dinero]), gasC),
        barra('Luz', comp.map((m) => m.luz[dinero]), luzC),
      ],
    },
    options: og,
  }));

  // 3. Share of the money
  const or = baseOptions((v) => `${v} %`);
  or.scales.x.stacked = true;
  or.scales.y.stacked = true;
  or.scales.y.max = 100;
  or.plugins.tooltip.callbacks = { title: titulo, label: (ctx) => ` ${ctx.dataset.label}: ${num(ctx.parsed.y, 1)} %` };
  const pct = (m, k) => {
    const tot = m.gas[dinero] + m.luz[dinero];
    return tot > 0 ? (m[k][dinero] / tot) * 100 : null;
  };
  charts.push(new Chart($('#ch-reparto'), {
    type: 'bar',
    data: {
      labels,
      datasets: [
        barra('Gas', comp.map((m) => pct(m, 'gas')), gasC, { borderRadius: 0 }),
        barra('Luz', comp.map((m) => pct(m, 'luz')), luzC, { borderRadius: 0 }),
      ],
    },
    options: or,
  }));

  // 4. Household energy in kWh (gas as kWh equivalent)
  const en = state.meses.filter((m) => m.gas.completo && m.luz.completo);
  const ok = baseOptions((v) => `${num(v)} kWh`);
  ok.scales.x.stacked = true;
  ok.scales.y.stacked = true;
  ok.plugins.tooltip.callbacks = {
    title: (items) => mesLabel(en[items[0].dataIndex].mes, true),
    label: (ctx) => {
      const m = en[ctx.dataIndex];
      return ctx.datasetIndex === 0
        ? ` Gas: ${num(ctx.parsed.y)} kWh eq. (${num(m.gas.m3)} m³)`
        : ` Luz: ${num(ctx.parsed.y)} kWh`;
    },
    footer: (items) => { const m = en[items[0].dataIndex]; return `Total: ${num(m.gas.kwh + m.luz.kwh)} kWh`; },
  };
  charts.push(new Chart($('#ch-energia'), {
    type: 'bar',
    data: {
      labels: en.map((m) => mesLabel(m.mes)),
      datasets: [barra('Gas (kWh eq.)', en.map((m) => m.gas.kwh), gasC), barra('Luz (kWh)', en.map((m) => m.luz.kwh), luzC)],
    },
    options: ok,
  }));

  // 5. Each in its own unit, every month with a complete reading (gas history included)
  const un = state.meses.filter((m) => m.gas.completo || m.luz.completo);
  const ou = baseOptions((v) => `${num(v)} m³`);
  ou.scales.y.title = { display: true, text: 'm³ de gas', color: gasC };
  ou.scales.y2 = {
    position: 'right', beginAtZero: true, grid: { display: false }, border: { display: false },
    ticks: { color: css('--text-2'), callback: (v) => `${num(v)} kWh`, maxTicksLimit: 6 },
    title: { display: true, text: 'kWh de luz', color: luzC },
  };
  ou.plugins.tooltip.callbacks = {
    title: (items) => mesLabel(un[items[0].dataIndex].mes, true),
    label: (ctx) => {
      const m = un[ctx.dataIndex];
      if (ctx.parsed.y == null) return null;
      return ctx.datasetIndex === 0
        ? ` Gas: ${num(ctx.parsed.y)} m³${m.gas.soloHistorial ? ' (del historial de la factura)' : ''}`
        : ` Luz: ${num(ctx.parsed.y)} kWh`;
    },
  };
  ou.plugins.tooltip.filter = (item) => item.parsed.y != null;
  const claro = (c) => `${c}66`;
  ou.plugins.legend.labels.generateLabels = (chart) => Chart.defaults.plugins.legend.labels.generateLabels(chart)
    .map((l) => (l.datasetIndex === 0 ? { ...l, fillStyle: gasC, strokeStyle: gasC } : l));
  charts.push(new Chart($('#ch-unidades'), {
    data: {
      labels: un.map((m) => mesLabel(m.mes)),
      datasets: [
        barra('Gas (m³)', un.map((m) => (m.gas.completo ? m.gas.m3 : null)),
          (ctx) => (ctx.type === 'data' && un[ctx.dataIndex] && un[ctx.dataIndex].gas.soloHistorial ? claro(gasC) : gasC),
          { type: 'bar', yAxisID: 'y', order: 2 }),
        {
          type: 'line', label: 'Luz (kWh)', yAxisID: 'y2', order: 1, data: un.map((m) => (m.luz.completo ? m.luz.kwh : null)),
          borderColor: luzC, backgroundColor: luzC, borderWidth: 2, pointRadius: 4, pointBorderColor: css('--surface'), pointBorderWidth: 2, tension: 0.25, spanGaps: false,
        },
      ],
    },
    options: ou,
  }));

  // 6. Price of the energy: $ per kWh (gas per kWh equivalent). "A precios de hoy" is flat by
  // definition, so this chart shows the billed prices then.
  const campoPrecio = dinero === 'pesosHoy' ? 'pesos' : dinero;
  const compP = comparables(campoPrecio);
  const op = baseOptions((v) => money(v));
  op.plugins.tooltip.callbacks = {
    title: (items) => mesLabel(compP[items[0].dataIndex].mes, true),
    label: (ctx) => ` ${ctx.dataset.label}: ${money(ctx.parsed.y)} por kWh`,
  };
  const linea = (label, data, color) => ({
    label, data, borderColor: color, backgroundColor: color, borderWidth: 2,
    pointRadius: 5, pointHoverRadius: 7, pointBorderColor: css('--surface'), pointBorderWidth: 2, tension: 0.25,
  });
  charts.push(new Chart($('#ch-precio'), {
    type: 'line',
    data: {
      labels: compP.map((m) => mesLabel(m.mes)),
      datasets: [
        linea('Gas ($ por kWh eq.)', compP.map((m) => (m.gas.kwh ? m.gas[campoPrecio] / m.gas.kwh : null)), gasC),
        linea('Luz ($ por kWh)', compP.map((m) => (m.luz.kwh ? m.luz[campoPrecio] / m.luz.kwh : null)), luzC),
      ],
    },
    options: op,
  }));
}

function renderFuentes() {
  const f = state.fuentes;
  const item = (n, nombre) => {
    const s = f[n];
    const cuando = s.actualizado ? new Date(s.actualizado).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' }) : 'nunca';
    return `<span class="${s.ok ? 'ok' : 'mal'}" title="${esc(s.url)}">${nombre}: ${s.facturas} facturas · ${cuando}</span>`;
  };
  $('#fuentes').innerHTML = item('gas', 'Gas Junín') + item('luz', 'Luz EDENSA');
}

function renderAvisos() {
  const out = [];
  for (const [n, nombre] of [['gas', 'Gas Junín'], ['luz', 'Luz EDENSA']]) {
    const s = state.fuentes[n];
    if (!s.ok) {
      out.push(['error', `<strong>No pude leer ${nombre}.</strong> ${esc(s.error)}. ${s.facturas
        ? 'Se muestran los últimos datos que se leyeron.'
        : '¿Está instalada y encendida la app en este Umbrel?'}`]);
    }
  }
  const comp = comparables();
  if (!comp.length) {
    out.push(['warn', 'Todavía no hay ningún mes con datos completos de gas y de luz a la vez. Los gráficos de comparación aparecen cuando las lecturas de los dos medidores cubren un mes entero.']);
  } else if (comp.length < 12) {
    out.push(['warn', `Hay ${comp.length} ${comp.length === 1 ? 'mes' : 'meses'} con datos completos de las dos energías (${mesLabel(comp[0].mes, true)} a ${mesLabel(comp[comp.length - 1].mes, true)}). La comparación entre invierno y verano se completa a medida que lleguen las facturas del año.`]);
  }
  $('#avisos').innerHTML = out.map(([k, h]) => `<div class="aviso ${k}">${h}</div>`).join('');
}

function renderKpis() {
  const comp = comparables();
  if (!comp.length) { $('#kpis').innerHTML = ''; return; }
  const gas = comp.reduce((s, m) => s + m.gas[dinero], 0);
  const luz = comp.reduce((s, m) => s + m.luz[dinero], 0);
  const pg = (gas / (gas + luz)) * 100;
  const ex = extras(dinero);
  const exGas = ex.meses.reduce((s, m) => s + m.gas, 0);
  const exLuz = ex.meses.reduce((s, m) => s + m.luz, 0);
  const tot = (m) => m.gas[dinero] + m.luz[dinero];
  const caro = comp.reduce((a, b) => (tot(b) > tot(a) ? b : a));
  const barato = comp.reduce((a, b) => (tot(b) < tot(a) ? b : a));
  const kwh = comp.reduce((s, m) => s + m.gas.kwh + m.luz.kwh, 0) / comp.length;
  const meses = `${comp.length} ${comp.length === 1 ? 'mes' : 'meses'}`;
  const tiles = [
    [`Gasto en ${meses} (${DINERO[dinero].corto.toLowerCase()})`, money(gas + luz),
      `<span class="dot gas"></span>${money(gas)} · <span class="dot luz"></span>${money(luz)}<div class="split"><span style="width:${pg}%"></span><span style="width:${100 - pg}%"></span></div>`],
    ['Parte del gas', `<span class="gas">${num(pg)} %</span>`, `la luz se lleva el ${num(100 - pg)} %`],
    ['Extra por temporada', `<span class="gas">${money(exGas)}</span>`,
      `de gas sobre su base, contra <span class="luz">${money(exLuz)}</span> de luz sobre la suya`],
    ['Mes más caro', mesLabel(caro.mes, true), `${money(tot(caro))} · el más barato: ${mesLabel(barato.mes)} (${money(tot(barato))})`],
    ['Energía promedio', `${num(kwh)} kWh/mes`, 'gas (kWh eq.) + luz'],
  ];
  $('#kpis').innerHTML = tiles.map(([k, v, d]) => `<div class="kpi"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');
}

function renderSubtitulos() {
  const campoEx = vistaExtras === 'kwh' ? 'kwh' : dinero;
  const ex = extras(campoEx);
  const comp = comparables(campoEx);
  const fmt = (v, e) => (campoEx === 'kwh' ? `${num(v)} ${UNIDAD[e]}` : money(v));
  if (ex.base.gas != null) {
    const mesBase = (k) => {
      const m = comp.find((x) => x[k][campoEx] === ex.base[k]);
      return m ? mesLabel(m.mes) : '';
    };
    $('#extras-sub').innerHTML = `Base de cada energía = su mes más bajo: gas ${fmt(ex.base.gas, 'gas')} (${mesBase('gas')}), luz ${fmt(ex.base.luz, 'luz')} (${mesBase('luz')}). `
      + 'Si cuando sube una barra naranja baja la azul (y al revés), una energía reemplaza a la otra según la época. '
      + (campoEx === 'kwh' ? 'En kWh (el gas, en kWh equivalentes).' : `Plata: ${DINERO[dinero].nombre}.`);
  } else {
    $('#extras-sub').textContent = 'Sin meses completos de las dos energías todavía.';
  }
  $('#gasto-sub').textContent = `Gas + luz por mes, ${DINERO[dinero].nombre}`;
  const campoPrecio = dinero === 'pesosHoy' ? 'pesos' : dinero;
  $('#precio-sub').textContent = `Pesos por cada kWh de energía comprada (el gas, por kWh equivalente: 1 m³ = ${num(state.kwhPorM3, 1)} kWh), ${DINERO[campoPrecio].nombre}${dinero === 'pesosHoy' ? ' (a precios de hoy sería una línea plana)' : ''}`;
}

function renderTabla() {
  const tb = $('#tabla tbody');
  const filas = [...state.meses].reverse();
  if (!filas.length) {
    tb.innerHTML = '<tr><td colspan="9" class="vacio muted">Todavía no hay datos de ninguna de las dos apps.</td></tr>';
    return;
  }
  tb.innerHTML = filas.map((m) => {
    const notas = [];
    if (m.gas.soloHistorial && !m.gas.conPesos) notas.push(dinero === 'pesosHoy' ? 'gas del historial de la factura' : 'gas solo del historial (sin importe)');
    else if (m.gas.dias && !m.gas.completo) notas.push(`gas: lectura de ${m.gas.dias} de ${m.dias} días`);
    if (m.gas.estimado) notas.push('gas estimado (falta la 2da cuota)');
    if (!m.luz.dias) notas.push('sin datos de luz');
    else if (!m.luz.completo) notas.push(`luz: lectura de ${m.luz.dias} de ${m.dias} días`);
    const hoy = dinero === 'pesosHoy';
    const g = (hoy ? m.gas.completo : m.gas.conPesos) ? m.gas[dinero] : null;
    const l = (hoy ? m.luz.completo : m.luz.conPesos) ? m.luz[dinero] : null;
    const tot = g != null && l != null ? g + l : null;
    const cls = (ok) => (ok ? 'num' : 'num parcial');
    return `<tr>
      <td>${esc(mesLabel(m.mes, true))}</td>
      <td class="${cls(m.gas.completo)}">${num(m.gas.m3)}</td><td class="${cls(m.gas.completo)}">${num(m.gas.kwh)}</td><td class="${cls(hoy ? m.gas.completo : m.gas.conPesos)}">${(hoy ? m.gas.dias : m.gas.diasPesos) ? money(m.gas[dinero]) : '—'}</td>
      <td class="${cls(m.luz.completo)}">${num(m.luz.kwh)}</td><td class="${cls(hoy ? m.luz.completo : m.luz.conPesos)}">${(hoy ? m.luz.dias : m.luz.diasPesos) ? money(m.luz[dinero]) : '—'}</td>
      <td class="num">${money(tot)}</td><td class="num">${tot ? `${num((g / tot) * 100)} %` : '—'}</td>
      <td class="muted">${esc(notas.join(' · '))}</td></tr>`;
  }).join('');
}

function renderNota() {
  $('#nota').innerHTML = `
    <h2>Cómo se arma</h2>
    <p>Cada lectura de medidor cubre un tramo de días (gas: unos dos meses; luz: uno). Su consumo y lo que se pagó por él se reparten en los meses que cubre, en proporción a los días. Así un mes junta lo consumido en ese mes, aunque la factura llegue después.</p>
    <p>Gas: se usan los m³ a 9300 kcal/m³ y la suma de las dos cuotas del bimestre. Si todavía falta la segunda cuota, el importe se estima como el doble de la primera. 1 m³ de gas = ${num(state.kwhPorM3, 2)} kWh de energía.</p>
    <p>"Total facturado" es lo que dice cada factura, con cargos fijos, impuestos e intereses. "Solo energía" es el consumo menos los subsidios (zona fría, Estado Nacional), sin cargos fijos ni impuestos. "A precios de hoy" multiplica el consumo de cada mes por lo que costó el kWh en el último mes con factura (${precioHoy.gas ? `gas ${money(precioHoy.gas.precio * state.kwhPorM3)} por m³, ${mesLabel(precioHoy.gas.mes)}` : 'gas sin datos'}; ${precioHoy.luz ? `luz ${money(precioHoy.luz.precio)} por kWh, ${mesLabel(precioHoy.luz.mes)}` : 'luz sin datos'}), con todos los cargos incluidos: deja afuera los aumentos de tarifa y muestra solo el cambio de consumo.</p>
    <p>Los gráficos de plata y de energía usan solo los meses que las lecturas de los dos medidores cubren completos. Los m³ de gas anteriores salen del historial que trae la factura (barras más claras) y no tienen importe.</p>
    <p>Los kWh miden energía comprada, no confort: un aire acondicionado entrega 3 a 4 kWh de frío o calor por cada kWh eléctrico, y una estufa a gas entrega menos que el gas que quema.</p>`;
}

function render() {
  document.querySelectorAll('[data-dinero]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.dinero === dinero)));
  document.querySelectorAll('[data-extras]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.extras === vistaExtras)));
  renderFuentes();
  renderAvisos();
  renderKpis();
  renderSubtitulos();
  renderTabla();
  renderNota();
  drawCharts();
}

document.querySelectorAll('[data-dinero]').forEach((b) => {
  b.onclick = () => {
    dinero = b.dataset.dinero;
    localStorage.setItem('gasvsluz.dinero', dinero);
    if (state) render();
  };
});

document.querySelectorAll('[data-extras]').forEach((b) => {
  b.onclick = () => {
    vistaExtras = b.dataset.extras;
    localStorage.setItem('gasvsluz.extras', vistaExtras);
    if (state) render();
  };
});

$('#btn-actualizar').onclick = async () => {
  $('#btn-actualizar').disabled = true;
  try {
    await load(true);
  } catch (err) {
    alert(err.message);
  }
  $('#btn-actualizar').disabled = false;
};

matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => state && drawCharts());

load().catch((err) => {
  $('#avisos').innerHTML = `<div class="aviso error">No se pudo cargar: ${esc(err.message)}</div>`;
});
setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 15 * 60 * 1000);
