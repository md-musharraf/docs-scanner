// In-browser regression check for the PDF engine. Run `npm run dev`, open /e2e/engine-check.html.
// Uses a real browser (pdf.js, canvas) so it exercises exactly what the app runs.
import * as pdfjs from 'pdfjs-dist';
import { PDFDocument, PDFName, StandardFonts, degrees, pushGraphicsState, popGraphicsState, concatTransformationMatrix, drawObject } from 'pdf-lib';
import { PDF20, encodeRevision6Password } from '/node_modules/@cantoo/pdf-lib/es/core/crypto.js';
import * as E from '../src/lib/pdfEngine.ts';
import * as C from '../src/lib/pdfCreate.ts';
import * as S from '../src/lib/pdfSecurity.ts';
import { extractPdfText, searchPdfPages } from '../src/lib/pdfText.ts';
import { renderPdfPage, openPdf } from '../src/lib/pdfRenderer.ts';
import { docxToBlocks, blocksToDocx } from '../src/lib/docx.ts';
import { documentToPDF } from '../src/lib/docPdf.ts';
import { sanitizeHtml, htmlToBlocks, blocksToHtml } from '../src/lib/richText.ts';
import { groupTextLines, applyPdfEdits, ocrToLines } from '../src/lib/pdfEdit.ts';
import { recognizeText, computeOcrStats, preprocessCanvasForOcr } from '../src/lib/ocr.ts';
import { makeSearchablePdf, imagesToSearchablePdf } from '../src/lib/docImport.ts';
import { createIdCardPDF, createNUpPDF } from '../src/lib/pdfLayout.ts';
import { estimatePerspectiveDimensions } from '../src/utils/geometry.ts';
import { autoDetectDocumentCorners } from '../src/lib/perspectiveTransform.ts';
import { applyImageFilter } from '../src/lib/imageFilters.ts';
import { compressImageToTargetKB } from '../src/services/imageCompressor.ts';
import { sanitizeFilename } from '../src/utils/formatters.ts';
import { scene, SCENES, cornerError } from './scan-scenes.js';

const results = [];
const near = (a, b, tol = 6) => Math.abs(a - b) <= tol;
async function check(name, fn) {
  document.getElementById('out').textContent += `\n… ${name}`;
  try {
    await fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, msg: err?.message || String(err) });
  }
}
function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}
const buf = (bytes) => bytes.slice().buffer;

/** 5 pages: portrait, portrait /Rotate 90, landscape, /Rotate 180, /Rotate 270 */
async function fixture() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  [[595, 842, 0], [595, 842, 90], [842, 595, 0], [595, 842, 180], [595, 842, 270]].forEach(([w, h, rot], i) => {
    const p = d.addPage([w, h]);
    p.drawText(`Hello page ${i + 1}`, { x: 50, y: h - 80, size: 24, font: f });
    if (rot) p.setRotation(degrees(rot));
  });
  d.setCreator('Fixture Maker');
  return d.save();
}

/** Text items as the reader sees them: top-left origin, angle 0 = upright */
async function layout(bytes) {
  const task = pdfjs.getDocument({ data: new Uint8Array(bytes).slice() });
  const doc = await task.promise;
  const out = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const pg = await doc.getPage(i);
    const vp = pg.getViewport({ scale: 1 });
    const tc = await pg.getTextContent();
    out.push({
      w: vp.width,
      h: vp.height,
      rot: pg.rotate,
      items: tc.items.filter((it) => it.str.trim()).map((it) => {
        const m = pdfjs.Util.transform(vp.transform, it.transform);
        return { s: it.str, x: m[4], y: m[5], ang: Math.round((Math.atan2(m[1], m[0]) * 180) / Math.PI) };
      }),
    });
  }
  await task.destroy();
  return out;
}

function makeImage(w, h, type, q) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d');
  x.fillStyle = '#cc3333';
  x.fillRect(0, 0, w, h);
  x.fillStyle = '#ffffff';
  x.fillRect(w / 4, h / 4, w / 2, h / 2);
  return c.toDataURL(type, q);
}

/** 'R' red, 'W' white or rgb for each fractional point of a rendered page */
async function pixels(bytes, pageNo, pts) {
  const r = await renderPdfPage(bytes, pageNo, 1, 'png');
  const img = new Image();
  // onload rather than decode(): decode() can stall in background tabs
  await new Promise((resolve, reject) => {
    img.onload = resolve;
    img.onerror = reject;
    img.src = r.dataUrl;
  });
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const ctx = c.getContext('2d');
  ctx.drawImage(img, 0, 0);
  return pts.map(([fx, fy]) => {
    const p = ctx.getImageData(Math.floor(fx * img.width), Math.floor(fy * img.height), 1, 1).data;
    if (p[0] > 150 && p[1] < 100) return 'R';
    if (p[0] > 200 && p[1] > 200 && p[2] > 200) return 'W';
    return `(${p[0]},${p[1]},${p[2]})`;
  }).join('');
}

const FIX = await fixture();
const summary = async (bytes) => (await layout(bytes)).map((p) => `${p.items.map((i) => i.s).join('|')}@${p.rot}`);

await check('merge keeps every page and rotation', async () => {
  const out = await summary(await E.mergePDFs([buf(FIX), buf(FIX)]));
  assert(out.length === 10 && out[6] === 'Hello page 2@90', out.join(', '));
});

await check('split extracts chosen pages in order, ignores out-of-range', async () => {
  const out = await summary(await E.splitPDF(buf(FIX), [4, 0, 99]));
  assert(out.join() === 'Hello page 5@270,Hello page 1@0', out.join(', '));
});

await check('reorganize reorders, duplicates and adds rotation', async () => {
  const out = await summary(await E.reorganizePDFPages(buf(FIX), [1, 0, 0], { 0: 90, 2: 270 }));
  assert(out.join() === 'Hello page 2@180,Hello page 1@0,Hello page 1@270', out.join(', '));
});

await check('remove pages keeps the rest and refuses to remove all', async () => {
  const out = await summary(await E.removePagesFromPDF(buf(FIX), [0, 2]));
  assert(out.join() === 'Hello page 2@90,Hello page 4@180,Hello page 5@270', out.join(', '));
  let threw = false;
  try {
    await E.removePagesFromPDF(buf(FIX), [0, 1, 2, 3, 4]);
  } catch {
    threw = true;
  }
  assert(threw, 'removing every page did not throw');
});

await check('page numbers sit upright at the visible bottom center on rotated pages', async () => {
  const pages = await layout(await E.addPageNumbersToPDF(buf(FIX), { position: 'bottom_center', format: 'page_of_total' }));
  pages.forEach((p, i) => {
    const n = p.items.find((it) => it.s === `Page ${i + 1} of 5`);
    assert(n, `page ${i + 1}: number missing`);
    assert(n.ang === 0, `page ${i + 1}: number tilted ${n.ang}°`);
    assert(near(n.y, p.h - 28), `page ${i + 1}: number at y=${n.y}, page height ${p.h}`);
    assert(n.x > p.w * 0.35 && n.x < p.w * 0.5, `page ${i + 1}: number not centered (x=${n.x}, w=${p.w})`);
  });
});

await check('page numbers top-right stay in the visible top-right corner', async () => {
  const pages = await layout(await E.addPageNumbersToPDF(buf(FIX), { position: 'top_right', format: 'page_only' }));
  pages.forEach((p, i) => {
    const n = p.items.find((it) => it.s === `${i + 1}`);
    assert(n && n.ang === 0 && n.x > p.w - 60 && n.y < 60, `page ${i + 1}: ${JSON.stringify(n)} on ${p.w}x${p.h}`);
  });
});

await check('watermark is centered and keeps its angle on rotated pages', async () => {
  const pages = await layout(await E.addWatermarkToPDF(buf(FIX), { text: 'DRAFT', angle: 0 }));
  pages.forEach((p, i) => {
    const n = p.items.find((it) => it.s === 'DRAFT');
    assert(n && n.ang === 0, `page ${i + 1}: watermark tilted ${n?.ang}°`);
    assert(near(n.x, p.w / 2 - 71, 15), `page ${i + 1}: watermark x=${n.x} on width ${p.w}`);
  });
});

await check('metadata round-trips, including multi-word keywords', async () => {
  const out = await E.updatePDFMetadata(buf(FIX), { title: 'T1', author: 'A', subject: 'S', keywords: ['invoice', 'march 2026'] });
  const meta = await E.getPDFMetadata(buf(out));
  assert(meta.title === 'T1' && meta.author === 'A' && meta.subject === 'S', JSON.stringify(meta));
  assert(meta.creator === 'Fixture Maker', `creator overwritten: ${meta.creator}`);
  assert(JSON.stringify(meta.keywords) === '["invoice","march 2026"]', JSON.stringify(meta.keywords));
});

await check('compress keeps the visible page shape of rotated pages', async () => {
  const pages = await layout(await E.compressPDFDocument(buf(FIX), { quality: 0.5, scale: 0.8 }));
  const dims = pages.map((p) => `${Math.round(p.w)}x${Math.round(p.h)}`).join();
  assert(dims === '595x842,842x595,842x595,595x842,842x595', dims);
});

await check('images to PDF: A4 auto-orientation, fit and letter landscape', async () => {
  const imgs = [
    { dataUrl: makeImage(400, 300, 'image/png') },
    { dataUrl: makeImage(300, 600, 'image/jpeg', 0.8) },
    { dataUrl: makeImage(200, 200, 'image/webp', 0.8) },
  ];
  const dims = async (opt) => (await layout(await E.imagesToPDF(imgs, opt))).map((p) => `${Math.round(p.w)}x${Math.round(p.h)}`).join();
  assert((await dims({ pageSize: 'a4', orientation: 'auto', margin: 20 })) === '842x595,595x842,595x842', 'a4 auto');
  assert((await dims({ pageSize: 'fit', orientation: 'auto', margin: 0 })) === '400x300,300x600,200x200', 'fit');
  assert((await dims({ pageSize: 'letter', orientation: 'landscape', margin: 30 })) === '792x612,792x612,792x612', 'letter');
});

await check('text to PDF: selectable Latin text with page numbers, raster fallback for other scripts', async () => {
  const latin = await C.textToPDF({ title: 'My Title', body: 'Hello world. '.repeat(400), font: 'sans', fontSize: 12, pageSize: 'a4', margin: 50, lineSpacing: 1.4, pageNumbers: true });
  assert(latin.selectableText && latin.pageCount === 2, `latin: ${latin.pageCount} pages, selectable=${latin.selectableText}`);
  const pages = await layout(latin.bytes);
  assert(pages[0].items[0].s === 'My Title' && pages[1].items.at(-1).s === '2 / 2', 'title or page number missing');
  const other = await C.textToPDF({ body: 'নমস্কার — हिन्दी — 你好', font: 'serif', fontSize: 14, pageSize: 'letter', margin: 40, lineSpacing: 1.5, pageNumbers: false });
  assert(!other.selectableText && other.pageCount === 1, 'non-Latin fallback');
});

await check('signature stamps land where placed on every page rotation', async () => {
  const stamped = await C.stampImagesOnPDF(buf(FIX), [0, 1, 2, 3, 4].map((i) => ({
    pageIndex: i, dataUrl: makeImage(100, 50, 'image/png'), x: 0.1, y: 0.1, width: 0.2, height: 0.1,
  })));
  for (let p = 1; p <= 5; p++) {
    const got = await pixels(stamped, p, [[0.105, 0.105], [0.2, 0.15], [0.295, 0.195], [0.31, 0.21]]);
    assert(got === 'RWRW', `page ${p}: expected RWRW, got ${got}`);
  }
});

await check('protect / unlock with AES password', async () => {
  const locked = await S.protectPDF(FIX, { userPassword: 'secret', allowPrinting: true, allowCopying: false, allowEditing: false });
  assert(await S.isPdfEncrypted(locked), 'not encrypted');
  let wrong = '';
  try {
    await S.unlockPDF(locked, 'nope');
  } catch (err) {
    wrong = err.name;
  }
  assert(wrong === 'WrongPasswordError', `wrong password gave: ${wrong || 'no error'}`);
  // A real reader (pdf.js) must refuse it without the password and open it with it
  let refused = false;
  try {
    await layout(locked);
  } catch (err) {
    refused = err?.name === 'PasswordException';
  }
  assert(refused, 'pdf.js opened the locked PDF without a password');
  const task = pdfjs.getDocument({ data: locked.slice(), password: 'secret' });
  assert((await task.promise).numPages === 5, 'pdf.js could not open it with the password');
  await task.destroy();
  const open = await S.unlockPDF(locked, 'secret');
  assert(!(await S.isPdfEncrypted(open)), 'still encrypted after unlock');
  assert((await summary(open)).length === 5, 'unlocked page count');
});

await check('owner-password-only PDFs (open without a password) keep their content when edited', async () => {
  const ownerOnly = await S.protectPDF(FIX, { userPassword: '', ownerPassword: 'owner', allowPrinting: true, allowCopying: false, allowEditing: false });
  const pages = await extractPdfText(await E.splitPDF(buf(ownerOnly), [1, 0]));
  assert(pages.map((p) => p.text).join() === 'Hello page 2,Hello page 1', JSON.stringify(pages));
  let locked = '';
  try {
    await E.splitPDF(buf(await S.protectPDF(FIX, { userPassword: 'pw', allowPrinting: true, allowCopying: true, allowEditing: true })), [0]);
  } catch (err) {
    locked = err.name;
  }
  assert(locked === 'WrongPasswordError', `a truly locked PDF gave: ${locked || 'no error'}`);
});

await check('text extraction returns each page', async () => {
  const pages = await extractPdfText(FIX);
  assert(pages.map((p) => p.text).join() === [1, 2, 3, 4, 5].map((n) => `Hello page ${n}`).join(), JSON.stringify(pages));
});

await check('text extraction keeps the space between separately placed words', async () => {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  const p = d.addPage([595, 842]);
  p.drawText('Invoice', { x: 50, y: 700, size: 14, font: f });
  p.drawText('Total', { x: 120, y: 700, size: 14, font: f });
  p.drawText('Next line', { x: 50, y: 680, size: 14, font: f });
  const [page] = await extractPdfText(await d.save());
  assert(page.text === 'Invoice Total\nNext line', JSON.stringify(page.text));
});

await check('text extraction keeps paragraph breaks', async () => {
  for (const lineSpacing of [1.2, 1.4, 1.8]) {
    const { bytes } = await C.textToPDF({ body: 'Dear team,\nline two\n\nRegards', font: 'sans', fontSize: 12, pageSize: 'a4', margin: 50, lineSpacing, pageNumbers: false });
    const [page] = await extractPdfText(bytes);
    assert(page.text === 'Dear team,\nline two\n\nRegards', `spacing ${lineSpacing}: ${JSON.stringify(page.text)}`);
  }
});

/* ------------------------- editing: Word, PDF text, OCR ------------------------- */

/** Dark pixels inside a box (visual points) of a page rendered at 2x */
async function darkPixels(bytes, pageNo, box) {
  const doc = await openPdf(bytes);
  const canvas = await doc.renderCanvas(pageNo, 2);
  doc.close();
  const data = canvas.getContext('2d').getImageData(Math.round(box.x * 2), Math.round(box.y * 2), Math.round(box.w * 2), Math.round(box.h * 2)).data;
  let dark = 0;
  for (let i = 0; i < data.length; i += 4) if (data[i] + data[i + 1] + data[i + 2] < 300) dark++;
  return dark;
}

await check('sanitizer keeps document structure and drops scripts, handlers and remote images', async () => {
  const html = sanitizeHtml(
    '<div><h1 style="color:red" onclick="x()">Title</h1><p>Hi <b>bold</b><script>alert(1)</script> <span style="font-weight:700">heavy</span></p>' +
      '<ul><li>a<ul><li>b</li></ul></li></ul><img src="http://evil.test/x.png"><table><tr><td>c1</td><td><b>c2</b></td></tr></table></div>'
  );
  const expected = '<h1>Title</h1><p>Hi <strong>bold</strong> <strong>heavy</strong></p><ul><li>a</li><li>b</li></ul><table><tbody><tr><td>c1</td><td><strong>c2</strong></td></tr></tbody></table>';
  assert(html === expected, html);
});

const TINY_PNG = (() => {
  const c = document.createElement('canvas');
  c.width = 40;
  c.height = 20;
  const x = c.getContext('2d');
  x.fillStyle = '#c33';
  x.fillRect(0, 0, 40, 20);
  return c.toDataURL('image/png');
})();

const DOC_BLOCKS = [
  { type: 'paragraph', style: 'h1', align: 'left', runs: [{ text: 'Quarterly Report' }] },
  { type: 'paragraph', style: 'p', align: 'center', runs: [{ text: 'Plain ' }, { text: 'bold', bold: true }, { text: ' and ' }, { text: 'italic', italic: true }, { text: ' and ' }, { text: 'under', underline: true }, { text: '\nsecond line & <tags>' }] },
  { type: 'paragraph', style: 'p', align: 'left', runs: [{ text: 'Apples' }], list: { ordered: false } },
  { type: 'paragraph', style: 'p', align: 'left', runs: [{ text: 'Pears' }], list: { ordered: false } },
  { type: 'paragraph', style: 'h2', align: 'left', runs: [{ text: 'Steps' }] },
  { type: 'paragraph', style: 'p', align: 'left', runs: [{ text: 'First' }], list: { ordered: true } },
  { type: 'paragraph', style: 'p', align: 'justify', runs: [{ text: 'Second' }], list: { ordered: true } },
  { type: 'table', rows: [[[{ text: 'Item' }], [{ text: 'Qty', bold: true }]], [[{ text: 'Pen' }], [{ text: '2' }]]] },
  { type: 'image', src: TINY_PNG, width: 40, height: 20 },
  { type: 'pagebreak' },
  { type: 'paragraph', style: 'p', align: 'right', runs: [{ text: 'End page' }] },
];

await check('Word (.docx) export → import keeps headings, marks, lists, tables, images and page breaks', async () => {
  const blob = await blocksToDocx(DOC_BLOCKS, 'Report');
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  for (const path of Object.keys(zip.files).filter((p) => p.endsWith('.xml') || p.endsWith('.rels'))) {
    const xml = new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml');
    assert(!xml.getElementsByTagName('parsererror').length, `${path} is not well-formed XML`);
    if (path === 'word/document.xml') {
      // Word rejects text anywhere but inside <w:t>
      const walker = xml.createTreeWalker(xml, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        assert(!n.textContent.trim() || n.parentNode.localName === 't', `stray text "${n.textContent}" inside <${n.parentNode.localName}>`);
      }
    }
  }
  const back = await docxToBlocks(await blob.arrayBuffer());
  const shape = back.map((b) => (b.type === 'paragraph' ? `${b.style}:${b.align}:${b.list ? (b.list.ordered ? 'ol' : 'ul') : '-'}` : b.type)).join(' ');
  assert(shape === 'h1:left:- p:center:- p:left:ul p:left:ul h2:left:- p:left:ol p:justify:ol table image pagebreak p:right:-', shape);
  const marks = back[1].runs.map((r) => `${r.text}${r.bold ? '*' : ''}${r.italic ? '/' : ''}${r.underline ? '_' : ''}`).join('|');
  assert(marks === 'Plain |bold*| and |italic/| and |under_|\nsecond line & <tags>', JSON.stringify(marks));
  assert(back[7].rows[0][1][0].bold && back[7].rows[1][0][0].text === 'Pen', 'table cells');
  assert(back[8].src.startsWith('data:image/png') && Math.round(back[8].width) === 40, `image ${back[8].width}`);
  // The editor HTML for the imported document round-trips through the sanitizer unchanged
  const html = blocksToHtml(back);
  const div = document.createElement('div');
  div.innerHTML = html;
  assert(blocksToHtml(htmlToBlocks(div)) === html, 'editor HTML not stable');
});

await check('document → PDF: selectable text with lists, table and page break; other scripts as sharp images', async () => {
  const latin = await documentToPDF(DOC_BLOCKS, 'Report');
  assert(latin.selectableText && latin.pageCount === 2, `latin pages=${latin.pageCount} selectable=${latin.selectableText}`);
  const text = (await extractPdfText(latin.bytes)).map((p) => p.text).join('\n---\n');
  for (const want of ['Quarterly Report', 'Plain bold and italic and under', '• Apples', '1. First', '2. Second', 'Item', 'Pen', '---\nEnd page']) {
    assert(text.replace(/\s+/g, ' ').includes(want.replace(/\s+/g, ' ')) || text.includes(want), `missing "${want}" in ${JSON.stringify(text)}`);
  }
  const hindi = await documentToPDF([{ type: 'paragraph', style: 'h1', align: 'left', runs: [{ text: 'नमस्ते दुनिया' }] }]);
  assert(!hindi.selectableText && hindi.pageCount === 1, 'hindi raster');
  assert((await darkPixels(hindi.bytes, 1, { x: 56, y: 56, w: 200, h: 30 })) > 50, 'hindi text not drawn');
});

/** Pages with /Rotate whose text still reads upright on screen (like scanned landscape pages) */
async function uprightFixture() {
  const d = await PDFDocument.create();
  const f = await d.embedFont(StandardFonts.Helvetica);
  for (const rot of [0, 90, 180, 270]) {
    const p = d.addPage([595, 842]);
    p.setRotation(degrees(rot));
    const view = E.visualFrame(p);
    p.drawText(`Upright ${rot}`, { ...view.toPdf(50, view.height - 80), size: 24, font: f, rotate: view.rotate });
    p.drawText('second', { ...view.toPdf(50 + f.widthOfTextAtSize(`Upright ${rot} `, 24), view.height - 80), size: 24, font: f, rotate: view.rotate });
  }
  return d.save();
}
const UPRIGHT = await uprightFixture();

await check('PDF text lines are found with position and size on every page rotation; sideways text is skipped', async () => {
  const doc = await openPdf(UPRIGHT);
  for (let p = 1; p <= 4; p++) {
    const ls = groupTextLines(await doc.textItems(p));
    assert(ls.length === 1 && ls[0].text === `Upright ${(p - 1) * 90} second`, `page ${p}: ${JSON.stringify(ls)}`);
    assert(near(ls[0].fontSize, 24, 0.5) && near(ls[0].x, 50, 1) && near(ls[0].baseline, 80, 1), `page ${p} geometry ${JSON.stringify(ls[0])}`);
  }
  doc.close();
  const sideways = await openPdf(FIX);
  const counts = [];
  for (let p = 1; p <= 5; p++) counts.push(groupTextLines(await sideways.textItems(p)).length);
  sideways.close();
  assert(counts.join() === '1,0,1,0,0', `sideways text should be skipped: ${counts}`);
});

await check('editing a line replaces it in place (rotated page), incl. Hindi text, and flatten removes the old text', async () => {
  const FIX = UPRIGHT;
  const doc = await openPdf(FIX);
  const [line] = groupTextLines(await doc.textItems(2));
  doc.close();
  const cover = { x: line.x - 1, y: line.top - 1, w: line.width + 2, h: line.height + 2 };
  const tail = { x: line.x + line.width - 30, y: line.top, w: 28, h: line.height };
  assert((await darkPixels(FIX, 2, tail)) > 20, 'fixture tail should have ink');
  const edit = { id: 'e1', pageIndex: 1, cover, bg: { r: 1, g: 1, b: 1 }, text: 'Bye page 2', x: line.x, baseline: line.baseline, fontSize: line.fontSize, family: 'sans', bold: false, color: { r: 0, g: 0, b: 0 } };
  const res = await applyPdfEdits(FIX, [edit]);
  const out = res.bytes;
  const placed = (await layout(out))[1].items.find((it) => it.s === 'Bye page 2');
  assert(placed && placed.ang === 0 && near(placed.x, line.x, 1) && near(placed.y, line.baseline, 1), `new text ${JSON.stringify(placed)}`);
  assert((await darkPixels(out, 2, tail)) === 0, 'old text still visible at the end of the line');
  // The old words are gone from the file itself, and the page stays real (selectable) text
  const text = (await extractPdfText(out)).map((p) => p.text);
  assert(text[1] === 'Bye page 2' && res.flattened.length === 0, `page 2 text ${JSON.stringify(text[1])}, flattened ${res.flattened}`);
  assert(text[0] === 'Upright 0 second' && text[3] === 'Upright 270 second', 'other pages changed');

  const hindi = (await applyPdfEdits(FIX, [{ ...edit, text: 'नमस्ते' }])).bytes;
  assert((await darkPixels(hindi, 2, { x: line.x, y: line.top, w: 40, h: line.height })) > 20, 'hindi replacement not drawn');

  // Erasing only part of a text run can't remove it cleanly: that page must become an image
  const partial = await applyPdfEdits(FIX, [{ ...edit, cover: { x: line.x - 1, y: line.top - 1, w: 40, h: line.height + 2 }, text: '' }]);
  assert(partial.flattened.join() === '1', `partial erase should flatten page 2, got ${partial.flattened}`);
  const partialText = (await extractPdfText(partial.bytes)).map((p) => p.text);
  assert(partialText[1] === '' && partialText[0] === 'Upright 0 second', JSON.stringify(partialText));

  // Text the remover can't reach (inside a Form XObject) must still never survive under an edit,
  // even when the new text contains the old text
  const wrapped = await PDFDocument.create();
  const [form] = await wrapped.embedPdf(FIX, [0]);
  wrapped.addPage([595, 842]).drawPage(form);
  const wrappedBytes = await wrapped.save();
  const wdoc = await openPdf(wrappedBytes);
  const [wline] = groupTextLines(await wdoc.textItems(1));
  wdoc.close();
  const appended = await applyPdfEdits(wrappedBytes, [{ ...edit, pageIndex: 0, cover: { x: wline.x - 1, y: wline.top - 1, w: wline.width + 2, h: wline.height + 2 }, text: `${wline.text} extra`, x: wline.x, baseline: wline.baseline }]);
  assert(appended.flattened.join() === '0', `hidden form text must force a flatten, got ${appended.flattened}`);

  const flat = (await applyPdfEdits(FIX, [edit], true)).bytes;
  const pages = await extractPdfText(flat);
  assert(pages.length === 4 && pages[1].text === '' && pages[0].text === 'Upright 0 second', JSON.stringify(pages.map((p) => p.text)));
  const dims = (await layout(flat)).map((p) => `${Math.round(p.w)}x${Math.round(p.h)}`).join();
  assert(dims === '595x842,842x595,595x842,842x595', dims);
});

await check('PDF/OCR text becomes editable paragraphs and lists (wrapped lines joined)', async () => {
  const { textToEditableBlocks } = await import('../src/lib/docImport.ts');
  const blocks = textToEditableBlocks(
    'This introduction is long enough that the PDF wrapped it across\nthe full width of the page, so it should be joined again.\n\n' +
      'Ship to:\nA. Kumar\n12 Park Road\n\n• Apples\n• Pears that are long enough to wrap onto the following line of\nthe page\n1. First\n2) Second'
  );
  const shape = blocks.map((b) => `${b.list ? (b.list.ordered ? 'ol' : 'ul') : 'p'}:${b.runs[0].text}`);
  const expected = [
    'p:This introduction is long enough that the PDF wrapped it across the full width of the page, so it should be joined again.',
    'p:Ship to:\nA. Kumar\n12 Park Road',
    'ul:Apples',
    'ul:Pears that are long enough to wrap onto the following line of the page',
    'ol:First',
    'ol:Second',
  ];
  assert(JSON.stringify(shape) === JSON.stringify(expected), JSON.stringify(shape, null, 1));
});

await check('offline OCR reads printed text and gives line boxes (bundled English model)', async () => {
  const c = document.createElement('canvas');
  c.width = 900;
  c.height = 260;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, 900, 260);
  x.fillStyle = '#111';
  x.font = '48px Arial';
  x.fillText('Invoice Total 1234', 40, 90);
  x.font = '36px Georgia';
  x.fillText('Paid on 5 March', 40, 190);
  const result = await recognizeText(c, ['eng']);
  assert(/Invoice Total 1234/.test(result.text) && /Paid on 5 March/.test(result.text), JSON.stringify(result.text));
  const lines = ocrToLines(result.lines, 1);
  assert(lines.length === 2, JSON.stringify(lines));
  assert(near(lines[0].x, 40, 6) && near(lines[0].baseline, 90, 4) && near(lines[0].fontSize, 48, 10), `line geometry ${JSON.stringify(lines[0])}`);
});

await check('OCR reads text in a shadowed, unevenly lit photo', async () => {
  const c = document.createElement('canvas');
  c.width = 1400;
  c.height = 520;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1400, 520);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.5, '#8d8a84');
  g.addColorStop(1, '#2e2c2a');
  x.fillStyle = g;
  x.fillRect(0, 0, 1400, 520);
  x.fillStyle = '#151515';
  x.font = '40px Arial';
  const lines = ['Invoice 2291 dated 14 March 2026', 'Customer Priya Sharma Kolkata', 'Please pay within 30 days', 'Phone 98300 12345 total 12,450.00'];
  lines.forEach((l, i) => x.fillText(l, 30, 60 + i * 146));
  const { text } = await recognizeText(c, ['eng']);
  // The global threshold used before lost the whole dark half of this image
  for (const l of lines) assert(text.includes(l), `missing "${l}" in ${JSON.stringify(text)}`);
});

await check('searchable PDF: scanned pages get invisible text in the right place (incl. /Rotate 90)', async () => {
  const c = document.createElement('canvas');
  c.width = 1000;
  c.height = 400;
  const x = c.getContext('2d');
  x.fillStyle = '#fff';
  x.fillRect(0, 0, 1000, 400);
  x.fillStyle = '#111';
  x.font = '48px Arial';
  x.fillText('Invoice Total 1234', 40, 90);
  x.fillText('Paid on 5 March', 40, 250);
  const d = await PDFDocument.create();
  const jpg = await d.embedJpg(c.toDataURL('image/jpeg', 0.92));
  for (const rot of [0, 90]) {
    const page = d.addPage(rot ? [200, 500] : [500, 200]);
    page.setRotation(degrees(rot));
    const v = E.visualFrame(page);
    page.drawImage(jpg, { ...v.toPdf(0, 0), width: v.width, height: v.height, rotate: v.rotate });
  }
  d.addPage([500, 200]).drawText('This page already has plenty of real text', { x: 20, y: 100, size: 14 });
  const src = await d.save();
  const out = await makeSearchablePdf(src, { langs: ['eng'] });
  assert(out.ocrPages === 2 && out.totalPages === 3, JSON.stringify({ ocrPages: out.ocrPages, totalPages: out.totalPages }));
  const pages = await extractPdfText(out.bytes);
  assert(/This page already/.test(pages[2].text), 'text page changed');
  const doc = await openPdf(out.bytes);
  try {
    for (const n of [1, 2]) {
      assert(/Invoice Total 1234/.test(pages[n - 1].text) && /Paid on 5 March/.test(pages[n - 1].text), `page ${n}: ${JSON.stringify(pages[n - 1].text)}`);
      const items = (await doc.textItems(n)).filter((i) => i.str.trim());
      const first = items.find((i) => /Invoice/.test(i.str));
      // Image px → visible page points is ×0.5: "Invoice" starts at x 20, baseline 45
      assert(first && near(first.x, 20, 6) && near(first.baseline, 45, 6), `page ${n} position ${JSON.stringify(first)}`);
    }
  } finally {
    doc.close();
  }
});

await check('scanned PDFs: fax-compressed (CCITT) images render', async () => {
  const d = await PDFDocument.create();
  const page = d.addPage([200, 200]);
  // 16x16 image, every row 8 white then 8 black pixels (T.4 codes: white 8 = 10011, black 8 = 000101)
  const bits = '10011000101'.repeat(16);
  const data = new Uint8Array(Math.ceil(bits.length / 8));
  for (let i = 0; i < bits.length; i++) if (bits[i] === '1') data[i >> 3] |= 0x80 >> (i & 7);
  const fax = d.context.register(
    d.context.stream(data, {
      Type: 'XObject',
      Subtype: 'Image',
      Width: 16,
      Height: 16,
      BitsPerComponent: 1,
      ColorSpace: 'DeviceGray',
      Filter: 'CCITTFaxDecode',
      DecodeParms: { K: 0, Columns: 16, Rows: 16 },
    })
  );
  page.node.setXObject(PDFName.of('Fax'), fax);
  page.pushOperators(pushGraphicsState(), concatTransformationMatrix(200, 0, 0, 200, 0, 0), drawObject('Fax'), popGraphicsState());
  const got = await pixels(await d.save(), 1, [[0.25, 0.5], [0.75, 0.5]]);
  assert(/^W\([0-5]?\d,[0-5]?\d,[0-5]?\d\)$/.test(got), `expected white then black, got ${got}`);
});

await check('protect: the open password does not also lift the print/copy/edit restrictions', async () => {
  const isOwnerPassword = async (bytes, password) => {
    const doc = await PDFDocument.load(bytes, { ignoreEncryption: true });
    const enc = doc.context.lookup(doc.context.trailerInfo.Encrypt);
    const O = enc.get(PDFName.of('O')).asBytes();
    const U = enc.get(PDFName.of('U')).asBytes();
    return new PDF20().checkOwnerPassword(encodeRevision6Password(password), O.subarray(32, 40), U.subarray(0, 48), O.subarray(0, 32));
  };
  const opts = { userPassword: 'secret', allowPrinting: false, allowCopying: false, allowEditing: false };
  assert(await isOwnerPassword(await S.protectPDF(FIX, { ...opts, ownerPassword: 'boss' }), 'boss'), 'owner password check is broken');
  assert(!(await isOwnerPassword(await S.protectPDF(FIX, opts), 'secret')), 'the open password is also the owner password');
});

await check('scanner: a page shot at an angle keeps its real proportions', async () => {
  // Pinhole camera (focal length 0.75 x long side) looking at an A4 sheet
  const W = 1080;
  const H = 1920;
  const f = 0.75 * H;
  const shoot = (tiltDeg, yawDeg) => {
    const t = (tiltDeg * Math.PI) / 180;
    const y = (yawDeg * Math.PI) / 180;
    const [topLeft, topRight, bottomRight, bottomLeft] = [[-105, -148.5], [105, -148.5], [105, 148.5], [-105, 148.5]].map(([px, py]) => {
      const Z = py * Math.sin(t);
      const X = px * Math.cos(y) + Z * Math.sin(y);
      const depth = 600 - px * Math.sin(y) + Z * Math.cos(y);
      return { x: W / 2 + (f * X) / depth, y: H / 2 + (f * py * Math.cos(t)) / depth };
    });
    return { topLeft, topRight, bottomRight, bottomLeft };
  };
  for (const [tilt, yaw] of [[0, 0], [35, 0], [30, 20], [10, 30]]) {
    const { width, height } = estimatePerspectiveDimensions(shoot(tilt, yaw), 4000, { width: W, height: H });
    assert(near(height / width, Math.SQRT2, 0.05), `tilt ${tilt}° yaw ${yaw}°: height/width ${(height / width).toFixed(3)}, A4 is 1.414`);
  }
});

await check('scanner: page corners are found within 1% on dark, wood, light, white and cluttered surfaces', async () => {
  for (const [name, bg, quad] of SCENES) {
    const err = cornerError(autoDetectDocumentCorners(scene(1080, 1440, quad, bg)), quad, 1080, 1440);
    assert(err < 1, `${name} on ${bg}: a corner is off by ${err.toFixed(1)}% of the photo diagonal`);
  }
});

await check('compress to a target size uses the budget without going over', async () => {
  const c = document.createElement('canvas');
  c.width = 2000;
  c.height = 1500;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(1000, 500, 10, 1000, 750, 2000);
  g.addColorStop(0, '#f2c9a0');
  g.addColorStop(1, '#30475e');
  x.fillStyle = g;
  x.fillRect(0, 0, 2000, 1500);
  x.fillStyle = '#c94';
  x.beginPath();
  x.ellipse(1000, 750, 500, 400, 0, 0, 7);
  x.fill();
  // A little sensor noise, like a real photo
  const img = x.getImageData(0, 0, 2000, 1500);
  let seed = 3;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const n = (seed / 2147483647 - 0.5) * 8;
    img.data[i] += n;
    img.data[i + 1] += n;
    img.data[i + 2] += n;
  }
  x.putImageData(img, 0, 0);
  const photo = await new Promise((r) => c.toBlob((b) => r(new File([b], 'photo.jpg', { type: 'image/jpeg' })), 'image/jpeg', 0.95));
  for (const kb of [20, 100]) {
    const r = await compressImageToTargetKB(photo, kb);
    assert(r.sizeBytes <= kb * 1024 && r.sizeBytes >= kb * 1024 * 0.85, `${kb} KB target gave ${(r.sizeBytes / 1024).toFixed(1)} KB at ${r.width}x${r.height}`);
  }
});

await check('file names from other apps cannot leave the save folder', async () => {
  for (const evil of ['../../shared_prefs/prefs.xml', '..\\..\\x.pdf', 'a/b/c.pdf', 'bad\u0000name\n.pdf', '....pdf']) {
    const name = sanitizeFilename(evil);
    assert(name && !/[/\\]|\.\.|\p{Cc}/u.test(name), `${JSON.stringify(evil)} became ${JSON.stringify(name)}`);
  }
  const long = sanitizeFilename(`${'x'.repeat(120)}.pdf`);
  assert(long.length <= 80 && long.endsWith('.pdf'), `long name lost its extension: ${long}`);
});

await check('compressPDFDocument respects quality & grayscale and compressPdfToTargetKB fits budget', async () => {
  const c = document.createElement('canvas');
  c.width = 1400;
  c.height = 1000;
  const x = c.getContext('2d');
  const g = x.createLinearGradient(0, 0, 1400, 1000);
  g.addColorStop(0, '#ff3300');
  g.addColorStop(0.5, '#33aa55');
  g.addColorStop(1, '#2244cc');
  x.fillStyle = g;
  x.fillRect(0, 0, 1400, 1000);
  // Add textured noise so JPEG quality actually shifts byte size sharply
  const img = x.getImageData(0, 0, 1400, 1000);
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 16807) % 2147483647;
    const n = (seed / 2147483647 - 0.5) * 40;
    img.data[i] = Math.min(255, Math.max(0, img.data[i] + n));
    img.data[i + 1] = Math.min(255, Math.max(0, img.data[i + 1] + n));
    img.data[i + 2] = Math.min(255, Math.max(0, img.data[i + 2] + n));
  }
  x.putImageData(img, 0, 0);
  const srcPdf = await E.imagesToPDF([{ dataUrl: c.toDataURL('image/png') }], { pageSize: 'a4', orientation: 'landscape', margin: 0 });
  const hi = await E.compressPDFDocument(srcPdf, { scale: 1.0, quality: 0.92 });
  const lo = await E.compressPDFDocument(srcPdf, { scale: 1.0, quality: 0.35 });
  assert(lo.byteLength < hi.byteLength * 0.65, `quality ignored: hi=${hi.byteLength}, lo=${lo.byteLength}`);
  const gray = await E.compressPDFDocument(srcPdf, { scale: 1.0, quality: 0.7, grayscale: true });
  const rendered = await renderPdfPage(gray, 1, 0.2, 'png');
  const gImg = new Image();
  await new Promise((r, rej) => { gImg.onload = r; gImg.onerror = rej; gImg.src = rendered.dataUrl; });
  const gc = document.createElement('canvas');
  gc.width = gImg.width; gc.height = gImg.height;
  const gx = gc.getContext('2d'); gx.drawImage(gImg, 0, 0);
  const px = gx.getImageData(Math.floor(gc.width / 2), Math.floor(gc.height / 2), 1, 1).data;
  assert(Math.abs(px[0] - px[1]) <= 4 && Math.abs(px[1] - px[2]) <= 4, `not grayscale: ${Array.from(px)}`);
  const fitted = await E.compressPdfToTargetKB(srcPdf, 120, { grayscale: true });
  assert(fitted.byteLength <= 120 * 1024, `target KB overshoot: ${Math.round(fitted.byteLength / 1024)} KB`);
  const opt = await E.optimizePDFLossless(FIX);
  assert((await summary(opt)).length === 5, 'lossless optimize broke pages');
});

await check('imagesToPDF supports A3/A5/Legal, cover fit & cream/black background', async () => {
  const imgs = [{ dataUrl: makeImage(400, 300, 'image/png') }];
  const dims = async (opt) => (await layout(await E.imagesToPDF(imgs, opt))).map((p) => `${Math.round(p.w)}x${Math.round(p.h)}`).join();
  assert((await dims({ pageSize: 'a5', orientation: 'portrait', margin: 10 })) === '420x595', 'a5');
  assert((await dims({ pageSize: 'legal', orientation: 'portrait', margin: 10 })) === '612x1008', 'legal');
  assert((await dims({ pageSize: 'a3', orientation: 'landscape', margin: 0, fitMode: 'cover', backgroundColor: 'cream' })) === '1191x842', 'a3 cover');
});

await check('tiled watermark draws multiple instances across the page', async () => {
  const out = await E.addWatermarkToPDF(buf(FIX), { text: 'COPY', tiled: true, opacity: 0.2, fontSize: 28, angle: -30 });
  const pages = await layout(out);
  const count = pages[0].items.filter((i) => i.s === 'COPY').length;
  assert(count >= 6, `expected tiled watermark >= 6 instances, got ${count}`);
});

await check('ID Card PDF & N-Up (2-up / 4-up) preserve rotations and page counts', async () => {
  const card = makeImage(300, 190, 'image/png');
  const idPdf = await createIdCardPDF({
    frontDataUrl: card,
    backDataUrl: card,
    layout: 'stacked',
    border: true,
    watermarkText: 'FOR KYC ONLY',
    title: 'Sample ID',
    pageSize: 'a4',
  });
  const idLayout = await layout(idPdf);
  assert(idLayout.length === 1 && Math.round(idLayout[0].w) === 595 && Math.round(idLayout[0].h) === 842, 'id card A4');
  assert(idLayout[0].items.some((i) => i.s === 'Sample ID'), 'id card title missing');
  assert(idLayout[0].items.some((i) => i.s === 'FOR KYC ONLY'), 'id card watermark missing');

  const n2 = await createNUpPDF(buf(UPRIGHT), { perSheet: 2, pageSize: 'a4', orientation: 'landscape', border: true });
  const n2Layout = await layout(n2);
  assert(n2Layout.length === 2 && Math.round(n2Layout[0].w) === 842 && Math.round(n2Layout[0].h) === 595, `2-up sheets: ${n2Layout.length}`);
  assert(n2Layout[0].items.every((i) => i.ang === 0) && n2Layout[1].items.every((i) => i.ang === 0), `2-up rotated text tilted: ${JSON.stringify(n2Layout)}`);
  assert(n2Layout[0].items.some((i) => i.s.includes('Upright 0')) && n2Layout[0].items.some((i) => i.s.includes('Upright 90')), '2-up missing page 1/2');
  assert(n2Layout[1].items.some((i) => i.s.includes('Upright 180')) && n2Layout[1].items.some((i) => i.s.includes('Upright 270')), '2-up missing page 3/4');

  const n4 = await createNUpPDF(buf(FIX), { perSheet: 4, pageSize: 'a4', orientation: 'portrait', border: false });
  assert((await layout(n4)).length === 2, '4-up should produce 2 sheets for 5 pages');
});

await check('OCR preprocess inverts dark-mode text & imagesToSearchablePdf + searchPdfPages + stats work', async () => {
  const dark = document.createElement('canvas');
  dark.width = 700; dark.height = 180;
  const dx = dark.getContext('2d');
  dx.fillStyle = '#111827';
  dx.fillRect(0, 0, 700, 180);
  dx.fillStyle = '#f8fafc';
  dx.font = '42px Arial';
  dx.fillText('Dark Mode OCR 987', 30, 105);
  const prep = preprocessCanvasForOcr(dark);
  assert(prep.width >= 1200, `expected upscale for tiny image, got ${prep.width}`);
  const corner = prep.getContext('2d').getImageData(4, 4, 1, 1).data;
  assert(corner[0] > 200, `dark background should invert to white paper, got ${corner[0]}`);
  prep.width = 0; prep.height = 0;

  const res = await recognizeText(dark, ['eng'], { psm: 'single_block', preprocess: true });
  assert(/Dark Mode OCR 987/i.test(res.text), `dark OCR failed: ${JSON.stringify(res.text)}`);
  const stats = computeOcrStats(res.lines);
  assert(stats.wordCount >= 3 && stats.avgConfidence > 50, JSON.stringify(stats));

  const imgPdf = await imagesToSearchablePdf([{ dataUrl: dark.toDataURL('image/png') }], {
    pageSize: 'a4',
    orientation: 'landscape',
    margin: 10,
    langs: ['eng'],
    preprocess: true,
  });
  const pages = await extractPdfText(imgPdf.bytes);
  const matches = searchPdfPages(pages, '987');
  assert(matches.length >= 1 && matches[0].pageNumber === 1, `searchPdfPages failed: ${JSON.stringify(pages)}`);

  const forced = await makeSearchablePdf(imgPdf.bytes, { langs: ['eng'], forceOcr: true });
  assert(forced.ocrPages === 1, 'forceOcr should re-OCR pages with existing text');
});

await check('image filters preserve ID headers, photos, gray boxes, dark-desk pages & sparse white pages', async () => {
  const stats = async (dataUrl, rect) => {
    const img = new Image();
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = dataUrl; });
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const rx = rect ? rect.x : 0;
    const ry = rect ? rect.y : 0;
    const rw = rect ? rect.w : c.width;
    const rh = rect ? rect.h : c.height;
    const d = ctx.getImageData(rx, ry, rw, rh).data;
    let sum = 0, dark = 0, white = 0, blue = 0;
    const n = rw * rh;
    for (let i = 0; i < d.length; i += 4) {
      const lum = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      sum += lum;
      if (lum < 120) dark++;
      if (lum >= 250) white++;
      if (d[i + 2] > d[i] + 40) blue++;
    }
    return { mean: sum / n, darkPct: (dark * 100) / n, whitePct: (white * 100) / n, bluePct: (blue * 100) / n };
  };

  // 1. Colored ID card: blue header, photo, gray box, dark text
  const card = document.createElement('canvas');
  card.width = 1000; card.height = 640;
  const cx = card.getContext('2d');
  cx.fillStyle = '#f8f4ec'; cx.fillRect(0, 0, 1000, 640);
  cx.fillStyle = '#1e3a8a'; cx.fillRect(0, 0, 1000, 120);
  cx.fillStyle = '#ffffff'; cx.font = 'bold 34px Arial'; cx.fillText('GOVERNMENT ID CARD', 120, 72);
  cx.fillStyle = '#b08968'; cx.fillRect(40, 160, 220, 280);
  cx.fillStyle = '#334155'; cx.fillRect(80, 330, 140, 110);
  cx.fillStyle = '#1f2937'; cx.font = '28px Arial'; cx.fillText('Name: Amit Verma', 300, 220);
  cx.fillStyle = '#d1d5db'; cx.fillRect(300, 380, 600, 80);

  const cardBw = await applyImageFilter(card, 'bw_document');
  const bwHeader = await stats(cardBw, { x: 0, y: 0, w: 1000, h: 120 });
  assert(bwHeader.darkPct > 80, `bw_document erased ID card header (darkPct=${bwHeader.darkPct.toFixed(1)}%)`);
  const bwShirt = await stats(cardBw, { x: 90, y: 340, w: 120, h: 90 });
  assert(bwShirt.darkPct > 90, `bw_document hollowed photo box (darkPct=${bwShirt.darkPct.toFixed(1)}%)`);

  const cardMc = await applyImageFilter(card, 'magic_color');
  const mcHeader = await stats(cardMc, { x: 0, y: 0, w: 1000, h: 120 });
  assert(mcHeader.bluePct > 80 && mcHeader.mean < 120, `magic_color washed out blue header: ${JSON.stringify(mcHeader)}`);
  const mcGray = await stats(cardMc, { x: 320, y: 390, w: 560, h: 60 });
  assert(mcGray.whitePct < 10 && mcGray.mean < 235, `magic_color erased gray box to white: ${JSON.stringify(mcGray)}`);

  // Auto-detect must not slice off the ID card header
  const cardCorners = autoDetectDocumentCorners(card);
  assert(cardCorners.topLeft.y < 40 && cardCorners.topRight.y < 40, `ID card header cropped off: ${JSON.stringify(cardCorners)}`);

  // 2. Sparse white doc in grayscale must stay white (not turn 85%+ black)
  const sparse = document.createElement('canvas');
  sparse.width = 800; sparse.height = 1000;
  const sx = sparse.getContext('2d');
  sx.fillStyle = '#ffffff'; sx.fillRect(0, 0, 800, 1000);
  sx.fillStyle = '#222222'; sx.font = '24px Arial'; sx.fillText('Short Invoice #1', 60, 120);
  const sparseGray = await stats(await applyImageFilter(sparse, 'grayscale'));
  assert(sparseGray.whitePct > 95 && sparseGray.mean > 250, `grayscale blackened sparse white page: ${JSON.stringify(sparseGray)}`);

  // 3. White page on a large dark desk must not be inverted in bw_document
  const desk = document.createElement('canvas');
  desk.width = 1000; desk.height = 1200;
  const dx = desk.getContext('2d');
  dx.fillStyle = '#1f2428'; dx.fillRect(0, 0, 1000, 1200);
  dx.fillStyle = '#f5f2eb'; dx.fillRect(220, 260, 560, 680);
  dx.fillStyle = '#111111'; dx.font = '28px Arial'; dx.fillText('Desk page text', 260, 340);
  const deskPaper = await stats(await applyImageFilter(desk, 'bw_document'), { x: 250, y: 400, w: 500, h: 400 });
  assert(deskPaper.whitePct > 95, `dark-desk page inverted or wiped: ${JSON.stringify(deskPaper)}`);

  // 4. Shadowed full-bleed page must not have its corner sliced off
  const shadow = document.createElement('canvas');
  shadow.width = 900; shadow.height = 1200;
  const shx = shadow.getContext('2d');
  const g = shx.createLinearGradient(0, 0, 900, 1200);
  g.addColorStop(0, '#f4f2ee'); g.addColorStop(0.5, '#b0aea8'); g.addColorStop(1, '#585652');
  shx.fillStyle = g; shx.fillRect(0, 0, 900, 1200);
  shx.fillStyle = '#1a1a1a'; shx.font = '28px Arial';
  for (let y = 120; y < 1100; y += 60) shx.fillText('Shadowed line ' + y, 70, y);
  const shCorners = autoDetectDocumentCorners(shadow);
  assert(shCorners.bottomRight.y > 1050 && shCorners.bottomLeft.y > 1050, `shadowed page sliced off: ${JSON.stringify(shCorners)}`);
});

const failed = results.filter((r) => !r.ok);
document.getElementById('out').textContent = results
  .map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok ? '' : `\n      ${r.msg}`}`)
  .join('\n') + `\n\n${results.length - failed.length}/${results.length} passed`;
document.title = failed.length ? `FAIL ${failed.length}` : 'PASS';
window.__engineCheck = { results, failed: failed.length };
