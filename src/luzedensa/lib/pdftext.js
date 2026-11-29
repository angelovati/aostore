// Extracts the text of a PDF rebuilding its layout: the text runs that share a
// baseline become one line, left to right, and runs separated by a visible gap
// are joined with " | ". EDENSA bills place each label and its value in separate
// runs of the same line, so this keeps them together (plain extraction order
// scatters them across the page).
let pdfjs;

async function load() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
}

const SAME_LINE = 2.5; // points of vertical tolerance between runs of one line
const GAP = 1.5; // points of horizontal space that count as a separation

function layoutLines(items) {
  const rows = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) < SAME_LINE);
    if (!row) rows.push((row = { y, runs: [] }));
    row.runs.push({ x, end: x + (it.width || 0), str: it.str });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((row) => {
    row.runs.sort((a, b) => a.x - b.x);
    let line = '';
    let end = null;
    for (const r of row.runs) {
      if (end !== null) line += r.x - end > GAP ? ' | ' : '';
      line += r.str;
      end = r.end;
    }
    return line.trim();
  });
}

async function pdfText(buffer) {
  const { getDocument } = await load();
  const doc = await getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: false,
    disableFontFace: true,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  const pages = [];
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      pages.push(layoutLines(content.items).join('\n'));
    }
  } finally {
    await doc.destroy();
  }
  return pages.join('\n=== PAGE ===\n');
}

module.exports = { pdfText, layoutLines };
