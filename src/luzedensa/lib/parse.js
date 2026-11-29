// Reads the consumption data out of the text of an EDENSA electricity bill
// ("Liquidación de Servicios Públicos"), as produced by lib/pdftext.js: one line
// per row of the page, with " | " between separate text runs. Every field is
// optional: a field the bill does not show is left out, never guessed.
// Field names follow the Gas Junín app, with m³ replaced by kWh, so both can be compared.

// "208.575,48" / "-123.469,11" -> number
function arNum(s) {
  if (s == null) return null;
  if (typeof s === 'number') return s;
  const t = String(s).replace(/[$\s]/g, '');
  if (!t || t === '-') return null;
  return Number(t.replace(/\./g, '').replace(',', '.'));
}

// "3/12/2026" -> "2026-12-03"
function arDate(s) {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(String(s || '').trim());
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

const round = (v, d = 2) => Number(v.toFixed(d));
const MONEY = String.raw`(-?\d{1,3}(?:\.\d{3})*,\d{2})`;
const DATE = String.raw`(\d{1,2}\/\d{1,2}\/\d{4})`;
const SEP = String.raw`\s*\|?\s*`;

function parseBill(text) {
  const c = { unidad: 'kWh' };
  const grab = (re, conv = (x) => x) => {
    const m = re.exec(text);
    return m ? conv(m[1]) : undefined;
  };
  const sumAll = (re) => {
    const vals = [...text.matchAll(re)].map((m) => arNum(m[1]));
    return vals.length ? round(vals.reduce((a, b) => a + b, 0)) : undefined;
  };

  c.comprobante = grab(/Ref\. de Pago:\s*\|\s*(\d{4}-\d{8})/);
  const liq = grab(/^(\d{4}-\d{8})\s*\|/m);
  const letra = grab(/^([ABC])$/m);
  if (liq) c.numeroFactura = letra ? `${letra}-${liq}` : liq;
  const per = grab(/Periodo de Facturaci[oó]n\s*\|\s*(\d{6})/);
  if (per) c.periodo = `${per.slice(0, 4)}-${per.slice(4)}`; // "2026-07", as EDENSA names it
  c.fechaImpresion = grab(new RegExp(String.raw`Fecha de emisi[oó]n:` + SEP + DATE), arDate); // printing date, not the issue date of the grid
  c.categoria = grab(/Tipo de tarifa o categor[ií]a:\s*\|\s*([^|\n]+)/, (s) => s.replace(/\s+/g, ' ').trim());
  c.segmento = c.categoria && (/\b(N\d)\b/.exec(c.categoria) || [])[1];

  // "Fecha lect. actual:17/06/2026 | Fecha lect. anterior:21/05/2026Días: | 27"
  c.lecturaActualFecha = grab(new RegExp(String.raw`Fecha lect\. actual:\s*` + DATE), arDate);
  c.lecturaAnteriorFecha = grab(new RegExp(String.raw`Fecha lect\. anterior:\s*` + DATE), arDate);
  c.dias = grab(/D[ií]as:\s*\|?\s*(\d+)/, Number);

  // "501145376 | EA | 21220 | 21480 | 1.000 | 260 | R" (meter, concept, previous, current, factor, kWh, read by)
  const med = /^(\d{6,12}) \| (EA\w*|ER\w*) \| (\d+) \| (\d+) \| ([\d.,]+) \| (\d+) \| ([REA])\b/m.exec(text);
  if (med) {
    let [ant, act] = [Number(med[3]), Number(med[4])];
    const factor = Number(med[5].replace(',', '.'));
    const kwh = Number(med[6]);
    // Columns are "Lect. Ant." then "Lect. actual"; trust the consumption if they ever come swapped
    if (Math.round((ant - act) * factor) === kwh) [ant, act] = [act, ant];
    c.medidor = med[1];
    c.conceptoMedicion = med[2];
    c.lecturaAnterior = ant;
    c.lecturaActual = act;
    c.factorMultiplicacion = factor;
    c.lecturaTipo = { R: 'real', E: 'estimada', A: 'ajustada' }[med[7]];
    c.volumenRegistrado = act - ant;
    c.consumoTotalKwh = kwh;
  }

  // Variable charge blocks: "EnergIa Activa | 154 kWh *230.62450$/kWh". The "(CS)" lines repeat
  // the kWh at the subsidised reference price and are not charged: they are left out.
  const tramos = [];
  for (const m of text.matchAll(/^((?:Excedente )?Energ[IiÍí]a Activa) \| (\d+(?:[.,]\d+)?) kWh \*([\d.]+)\$\/kWh/gm)) {
    const kwh = Number(m[2].replace(',', '.'));
    const precio = Number(m[3]);
    tramos.push({ concepto: m[1].replace(/EnergIa/, 'Energía'), kwh, precio, importe: round(kwh * precio) });
  }
  if (tramos.length) {
    c.tramos = tramos;
    c.kwhFacturados = tramos.reduce((s, t) => s + t.kwh, 0);
  }
  c.importeConsumo = sumAll(new RegExp(String.raw`^(?:Excedente )?Energ[IiÍí]a Activa \| ` + MONEY + '$', 'gm'));
  if (c.importeConsumo === undefined && tramos.length) c.importeConsumo = round(tramos.reduce((s, t) => s + t.importe, 0));
  if (c.kwhFacturados && c.importeConsumo !== undefined) {
    // Weighted price of the blocks before the subsidy, like precioM3 in Gas Junín
    c.precioKwh = round(c.importeConsumo / c.kwhFacturados, 6);
  }

  c.cargoFijo = grab(new RegExp(String.raw`^Cargo Fijo \| ` + MONEY, 'm'), arNum);
  c.subsidio = sumAll(new RegExp(String.raw`^SUBSIDIO[^|\n]*\| ` + MONEY, 'gm'));
  if (c.subsidio !== undefined && c.kwhFacturados) {
    c.precioKwhNeto = round((c.importeConsumo + c.subsidio) / c.kwhFacturados, 6);
  }
  c.cargoTransicion = grab(new RegExp(String.raw`Cargo Transicion Tarifaria \| ` + MONEY), arNum);
  c.importeInteresesMora = sumAll(new RegExp(String.raw`[Ii]nter[eé]s(?:es)? (?:por|de) mora[^|\n]*\| ` + MONEY, 'g'));
  c.interesesMora = c.importeInteresesMora !== undefined;
  c.totalVinculados = grab(new RegExp(String.raw`SUBTOTAL ENERGIA Y CONCEPTOS GRAVADOS \| ` + MONEY), arNum);
  c.impuestos = grab(new RegExp(String.raw`SUBTOTAL IMPUESTOS \| ` + MONEY), arNum);
  c.cargosVarios = sumAll(new RegExp(String.raw`SUBTOTAL CARGOS VARIOS[^|\n]*\| ` + MONEY, 'g'));
  c.totalAPagar = grab(new RegExp(String.raw`Total a pagar: \| \$ \| ` + MONEY), arNum);
  c.vencimiento = grab(new RegExp(String.raw`Esta liquidaci[oó]n vence el \| ` + DATE), arDate);
  c.segundoVencimiento = grab(new RegExp(String.raw`2do\. vencimiento \| ` + DATE), arDate);
  c.proximoVencimiento = grab(new RegExp(String.raw`pr[oó]xima liquidaci[oó]n vence el d[ií]a: \| ` + DATE), arDate);
  c.gastoDiario = grab(new RegExp(String.raw`gasto de energ[ií]a diaria es de \$ \| ` + MONEY), arNum);
  c.tarifaSocial = c.subsidio !== undefined || /TARIFA SOCIAL/i.test(text);

  // Control: the subtotals have to add up to the total, otherwise some block was missed
  const subtotales = [...text.matchAll(new RegExp(String.raw`SUBTOTAL [^|\n]*\| ` + MONEY, 'g'))].map((m) => arNum(m[1]));
  if (subtotales.length && c.totalAPagar !== undefined) {
    c.controlSubtotales = Math.abs(subtotales.reduce((a, b) => a + b, 0) - c.totalAPagar) < 0.05;
  }

  for (const k of Object.keys(c)) if (c[k] === undefined || c[k] === null) delete c[k];
  return c;
}

const KEY_FIELDS = ['kwhFacturados', 'precioKwh', 'periodo', 'lecturaActual', 'consumoTotalKwh', 'totalAPagar'];

function missingFields(c) {
  const faltan = KEY_FIELDS.filter((k) => c[k] === undefined);
  if (c.controlSubtotales === false) faltan.push('controlSubtotales');
  return faltan;
}

module.exports = { parseBill, missingFields, arNum, arDate };
