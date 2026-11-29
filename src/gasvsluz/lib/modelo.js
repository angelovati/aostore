// Turns the bills of Gas Junín and Luz EDENSA into one monthly series that can be compared.
//
// Each meter reading covers a stretch of days (gas: about two months, electricity: about one),
// so its consumption and its cost are spread over the calendar months it covers, in proportion
// to the days. Gas volume is taken at 9300 kcal/m³ and converted to kWh with the same energy
// content, so both can be added up and compared on one scale.

const KWH_POR_M3 = (9300 * 4.1868) / 3600; // 9300 kcal = 10.8159 kWh
const DIA = 864e5;

const round = (v, d = 2) => (v == null ? null : Number(v.toFixed(d)));
const t = (iso) => Date.parse(`${iso}T00:00:00Z`);
const mesDe = (ms) => new Date(ms).toISOString().slice(0, 7);

// Days of [desde, hasta) that fall in each month: { "2026-07": 14, ... }
function diasPorMes(desde, hasta) {
  const out = {};
  for (let d = t(desde); d < t(hasta); d += DIA) {
    const m = mesDe(d);
    out[m] = (out[m] || 0) + 1;
  }
  return out;
}

function diasDelMes(mes) {
  const [y, m] = mes.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

// Gas: the two monthly bills of a two-month period share its reading; their amounts add up.
// When only the first of the two has been issued, the period's cost is estimated as twice it.
function periodosGas(facturas) {
  const porClave = new Map();
  for (const f of facturas || []) {
    const c = f.consumo;
    if (!c || !c.periodoClave || !c.lecturaAnteriorFecha || !c.lecturaActualFecha) continue;
    const p = porClave.get(c.periodoClave) || { clave: c.periodoClave, c, cuotas: [] };
    p.cuotas.push(f);
    porClave.set(c.periodoClave, p);
  }
  const out = [];
  for (const { clave, c, cuotas } of porClave.values()) {
    const m3 = c.consumo9300M3 ?? (c.consumoTotalM3 != null && c.poderCalorifico
      ? (c.consumoTotalM3 * c.poderCalorifico) / 9300 : c.consumoTotalM3);
    if (m3 == null) continue;
    const factor = cuotas.length >= 2 ? 1 : 2;
    const sum = (fn) => cuotas.reduce((s, f) => s + (fn(f) || 0), 0) * factor;
    out.push({
      energia: 'gas',
      clave,
      desde: c.lecturaAnteriorFecha,
      hasta: c.lecturaActualFecha,
      lectura: c.lecturaTipo || null,
      m3,
      kwh: m3 * KWH_POR_M3,
      pesos: sum((f) => f.importe),
      pesosEnergia: sum((f) => (f.consumo.importeConsumo || 0) + (f.consumo.subsidioZonaFria || 0)),
      estimado: factor === 2,
      facturas: cuotas.map((f) => f.nro),
    });
  }
  return out;
}

// Earlier two-month periods only known from the history printed on the gas bill ("2026/01": m³).
// Period b of year Y is read from about the 16th of month 2b-2 to the 15th of month 2b
// (the end is exclusive: the next period starts that same 16th).
function historialGas(facturas, conocidos) {
  const ultima = (facturas || []).find((f) => f.consumo && f.consumo.historial);
  if (!ultima) return [];
  const out = [];
  for (const [clave, m3] of Object.entries(ultima.consumo.historial)) {
    if (conocidos.has(clave) || m3 == null) continue;
    const [y, b] = clave.split('/').map(Number);
    const ini = new Date(Date.UTC(y, 2 * b - 3, 16)).toISOString().slice(0, 10);
    const fin = new Date(Date.UTC(y, 2 * b - 1, 16)).toISOString().slice(0, 10);
    out.push({ energia: 'gas', clave, desde: ini, hasta: fin, m3, kwh: m3 * KWH_POR_M3, pesos: null, pesosEnergia: null, soloHistorial: true });
  }
  return out;
}

function periodosLuz(facturas) {
  const out = [];
  for (const f of facturas || []) {
    const c = f.consumo || {};
    const desde = c.lecturaAnteriorFecha || f.periodoDesde;
    const hasta = c.lecturaActualFecha || f.periodoHasta;
    const kwh = c.consumoTotalKwh ?? f.kwhGrilla;
    if (!desde || !hasta || kwh == null) continue;
    out.push({
      energia: 'luz',
      clave: c.periodo || f.periodo,
      desde,
      hasta,
      lectura: c.lecturaTipo || null,
      kwh,
      pesos: f.importe ?? null,
      pesosEnergia: c.importeConsumo != null ? c.importeConsumo + (c.subsidio || 0) : null,
      facturas: [f.nro],
    });
  }
  return out;
}

// Monthly series. A month counts as complete for an energy when its readings cover every day of it.
function serieMensual(gasFacturas, luzFacturas) {
  const gas = periodosGas(gasFacturas);
  const gasHist = historialGas(gasFacturas, new Set(gas.map((p) => p.clave)));
  const luz = periodosLuz(luzFacturas);
  const meses = new Map();
  const mes = (m) => {
    if (!meses.has(m)) {
      meses.set(m, {
        mes: m, dias: diasDelMes(m),
        gas: { dias: 0, diasPesos: 0, m3: 0, kwh: 0, pesos: 0, pesosEnergia: 0, estimado: false, soloHistorial: false },
        luz: { dias: 0, diasPesos: 0, kwh: 0, pesos: 0, pesosEnergia: 0 },
      });
    }
    return meses.get(m);
  };
  for (const p of [...gas, ...gasHist, ...luz]) {
    const total = (t(p.hasta) - t(p.desde)) / DIA;
    if (total <= 0) continue;
    for (const [m, d] of Object.entries(diasPorMes(p.desde, p.hasta))) {
      const parte = d / total;
      const e = mes(m)[p.energia];
      e.dias += d;
      e.kwh += p.kwh * parte;
      if (p.m3 != null) e.m3 += p.m3 * parte;
      if (p.pesos != null) {
        e.diasPesos += d;
        e.pesos += p.pesos * parte;
        e.pesosEnergia += (p.pesosEnergia || 0) * parte;
      }
      if (p.estimado) e.estimado = true;
      if (p.soloHistorial) e.soloHistorial = true;
    }
  }
  const lista = [...meses.values()].sort((a, b) => a.mes.localeCompare(b.mes));
  for (const m of lista) {
    for (const k of ['gas', 'luz']) {
      const e = m[k];
      e.completo = e.dias >= m.dias;
      e.conPesos = e.diasPesos >= m.dias;
      e.kwh = round(e.kwh, 1);
      if (k === 'gas') e.m3 = round(e.m3, 1);
      e.pesos = e.diasPesos ? round(e.pesos) : null;
      e.pesosEnergia = e.diasPesos ? round(e.pesosEnergia) : null;
      if (!e.dias) {
        e.kwh = null;
        if (k === 'gas') e.m3 = null;
      }
    }
    // Both energies fully known (consumption and money): the months the comparison charts use
    m.comparable = m.gas.completo && m.gas.conPesos && m.luz.completo && m.luz.conPesos;
  }
  return { meses: lista, periodos: { gas: [...gasHist, ...gas], luz }, kwhPorM3: KWH_POR_M3 };
}

// What goes above the cheapest month of each energy, over the comparable months: the extra
// that heating (gas) or cooling and other seasonal use (electricity) adds to the base.
function extrasSobreBase(meses, campo) {
  const comp = meses.filter((m) => m.comparable);
  if (!comp.length) return { base: { gas: null, luz: null }, meses: [] };
  const base = {
    gas: Math.min(...comp.map((m) => m.gas[campo])),
    luz: Math.min(...comp.map((m) => m.luz[campo])),
  };
  return {
    base,
    meses: comp.map((m) => ({ mes: m.mes, gas: round(m.gas[campo] - base.gas), luz: round(m.luz[campo] - base.luz) })),
  };
}

module.exports = { serieMensual, extrasSobreBase, periodosGas, periodosLuz, historialGas, diasPorMes, KWH_POR_M3 };
