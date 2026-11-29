// Reads the consumption data out of the text of a Grupo Servicios Junín gas bill
// (as produced by lib/pdftext.js). Every field is optional: a field the bill
// does not show (or shows in an unexpected place) is left out, never guessed.

// "208.575,48" / "-123.469,11" -> number
function arNum(s) {
  if (s == null) return null;
  const t = String(s).replace(/[$\s]/g, '');
  if (!t || t === '-') return null;
  return Number(t.replace(/\./g, '').replace(',', '.'));
}

// "1,497" / "593.45" -> number
function usNum(s) {
  return s == null ? null : Number(String(s).replace(/,/g, ''));
}

// "3/12/2026" -> "2026-12-03"
function arDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

const MONEY = String.raw`(-?[\d.]+,\d{2})`;
const DATE = String.raw`(\d{1,2}\/\d{1,2}\/\d{4})`;

function parseBill(text) {
  const c = {};
  const grab = (re, conv = (x) => x) => {
    const m = re.exec(text);
    return m ? conv(m[1]) : undefined;
  };

  c.periodo = grab(/(\d+\w*\.\/\d{4})\s*Periodo:/);
  const pm = /^(\d+)\w*\.\/(\d{4})$/.exec(c.periodo || '');
  // Bills are issued monthly but the meter is read every two months: the
  // period "4to./2026" is the 4th two-month block of 2026, history key "2026/04"
  c.periodoClave = pm ? `${pm[2]}/${pm[1].padStart(2, '0')}` : undefined;
  c.categoria = grab(/^(R_[\d_]+|[A-Z]{1,3}_[\d_]+)$/m);
  c.bimestral = /\bBimestral\b/.test(text);

  // "Importe consumo m3 593.45 x 363.880000 215.942,77"
  const ic = new RegExp(String.raw`Importe consumo m3\s+([\d.,]+)\s*x\s*([\d.,]+)\s+` + MONEY).exec(text);
  if (ic) {
    c.m3Facturados = usNum(ic[1]);
    c.precioM3 = usNum(ic[2]);
    c.importeConsumo = arNum(ic[3]);
  }
  c.cargoFijo = grab(new RegExp(String.raw`Cargo fijo\s+` + MONEY), arNum);
  c.subsidioZonaFria = grab(new RegExp(String.raw`Subsidio Zona Fria[^\n]*?\s` + MONEY), arNum);
  c.valorGas = grab(new RegExp(String.raw`Valor Gas\s+` + MONEY), arNum);
  c.totalVinculados = grab(new RegExp(String.raw`Total Conceptos Vinculados al Servicio\(\d\)\s+` + MONEY), arNum);
  c.totalNoVinculados = grab(new RegExp(String.raw`Total Concepto no Vinculados al Servicio\s+` + MONEY), arNum);
  c.vencimiento = grab(new RegExp(String.raw`Total a pagar Vto\.:\s*` + DATE), arDate);
  c.proximoVencimiento = grab(new RegExp(String.raw`proximos vencimientos:\s*` + DATE), arDate);
  c.interesesMora = /Intereses por mora factura/.test(text);
  c.tarifaSocial = /BENEFICIO DE LA TARIFA SOCIAL/i.test(text);

  // Meter line "1234567 15/08/2026" (meter number and previous reading date)
  const med = new RegExp(String.raw`^(\d{6,8}) ` + DATE + '$', 'm').exec(text);
  if (med) {
    c.medidor = med[1];
    c.lecturaAnteriorFecha = arDate(med[2]);
  }
  // Reading line "19754 LR14/10/202618671": current reading, type, its date, previous reading
  const lec = /^(\d+) (L[REA])(\d{1,2}\/\d{1,2}\/\d{4})(\d+)$/m.exec(text);
  if (lec) {
    c.lecturaActual = Number(lec[1]);
    c.lecturaTipo = { LR: 'real', LE: 'estimada', LA: 'ajustada' }[lec[2]];
    c.lecturaActualFecha = arDate(lec[3]);
    c.lecturaAnterior = Number(lec[4]);
  }
  c.volumenRegistrado = grab(/^([\d,]+)\s*Vol\.registrado/m, usNum);
  if (c.volumenRegistrado == null && c.lecturaActual != null && c.lecturaAnterior != null) {
    c.volumenRegistrado = c.lecturaActual - c.lecturaAnterior;
  }
  // Temperature and pressure correction factors (two lines like "1.011380")
  const factors = [...text.matchAll(/^(1\.0\d{4,6})$/gm)].map((m) => Number(m[1]));
  if (factors.length >= 2 && c.volumenRegistrado != null) {
    c.factorCorreccion = Number((factors[0] * factors[1]).toFixed(6));
    // The bill truncates to 2 decimals (1497 × factors = 1536.519 is printed as 1536.51)
    c.consumoTotalM3 = Math.floor(c.volumenRegistrado * factors[0] * factors[1] * 100 + 1e-6) / 100;
  }
  // Calorific power, e.g. "9930" on its own line (the chart axis stops far lower)
  const pc = [...text.matchAll(/^(\d{4,5})$/gm)].map((m) => Number(m[1])).find((n) => n >= 8000 && n <= 12000);
  if (pc) c.poderCalorifico = pc;

  // History printed on the bill: "2026/04 R 1640.60" (m3 at 9300 kcal per two-month period)
  const hist = {};
  for (const m of text.matchAll(/^(\d{4}\/\d{2}) ([RLEA]) ([\d.]+)$/gm)) hist[m[1]] = usNum(m[3]);
  if (Object.keys(hist).length) c.historial = hist;
  if (c.periodoClave && hist[c.periodoClave] != null) c.consumo9300M3 = hist[c.periodoClave];
  else if (c.consumoTotalM3 && c.poderCalorifico) {
    c.consumo9300M3 = Number((c.consumoTotalM3 * c.poderCalorifico / 9300).toFixed(2));
  }

  for (const k of Object.keys(c)) if (c[k] === undefined || c[k] === null) delete c[k];
  return c;
}

const KEY_FIELDS = ['m3Facturados', 'precioM3', 'periodo', 'lecturaActual', 'consumoTotalM3'];

function missingFields(c) {
  return KEY_FIELDS.filter((k) => c[k] === undefined);
}

module.exports = { parseBill, missingFields, arNum, usNum, arDate };
