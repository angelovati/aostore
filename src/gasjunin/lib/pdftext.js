// Extracts the text of a PDF, one line per text run, page by page.
let pdfjs;

async function load() {
  if (!pdfjs) pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  return pdfjs;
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
      let text = '';
      for (const item of content.items) {
        text += item.str;
        if (item.hasEOL) text += '\n';
      }
      pages.push(text.replace(/\n{2,}/g, '\n'));
    }
  } finally {
    await doc.destroy();
  }
  return pages.join('\n=== PAGE ===\n');
}

module.exports = { pdfText };
