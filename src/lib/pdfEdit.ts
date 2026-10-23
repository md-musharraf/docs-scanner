import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { loadPdfForEditing, visualFrame } from './pdfEngine';
import { removeTextInBoxes } from './pdfTextRemoval';
import type { UserBox } from './pdfTextRemoval';
import { canEncode } from './pdfCreate';
import { openPdf } from './pdfRenderer';
import type { VisualTextItem } from './pdfRenderer';
import type { OcrLine } from './ocr';
import { logger } from '../core/logger';

/**
 * Editing existing PDFs. Text is replaced by covering the old line with the paper colour and
 * drawing the new text in a matching size, font and ink colour — this works the same on
 * digital PDFs (text layer) and scans (lines found by OCR). All coordinates are points on the
 * page as the reader sees it (rotation applied, top-left origin).
 */

export type FontFamily = 'sans' | 'serif' | 'mono';
export interface RGB {
  r: number;
  g: number;
  b: number;
}

export interface TextLine {
  text: string;
  x: number;
  top: number;
  width: number;
  height: number;
  baseline: number;
  fontSize: number;
  family: FontFamily;
}

export interface PdfEdit {
  id: string;
  pageIndex: number;
  /** Area painted over with `bg` (the replaced line, or an erased region) */
  cover?: { x: number; y: number; w: number; h: number };
  bg: RGB;
  /** New text; may hold several lines */
  text: string;
  x: number;
  baseline: number;
  fontSize: number;
  family: FontFamily;
  bold: boolean;
  color: RGB;
}

/** Join pdf.js text runs into whole lines (runs on one baseline with small gaps) */
export function groupTextLines(items: VisualTextItem[]): TextLine[] {
  const sorted = [...items].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const lines: (TextLine & { right: number })[] = [];
  for (const it of sorted) {
    const top = it.baseline - it.fontSize * it.ascent;
    const bottom = it.baseline - it.fontSize * it.descent;
    const line = lines.find(
      (l) =>
        Math.abs(l.baseline - it.baseline) < Math.max(l.fontSize, it.fontSize) * 0.3 &&
        it.x - l.right < Math.max(l.fontSize, it.fontSize) * 1.2 &&
        it.x - l.right > -Math.max(l.fontSize, it.fontSize) * 0.5
    );
    if (!line) {
      lines.push({ text: it.str, x: it.x, top, width: it.width, height: bottom - top, baseline: it.baseline, fontSize: it.fontSize, family: it.family, right: it.x + it.width });
      continue;
    }
    const gap = it.x - line.right;
    const needsSpace = gap > it.fontSize * 0.15 && !/\s$/.test(line.text) && !/^\s/.test(it.str);
    line.text += (needsSpace ? ' ' : '') + it.str;
    const newTop = Math.min(line.top, top);
    line.height = Math.max(line.top + line.height, bottom) - newTop;
    line.top = newTop;
    line.right = Math.max(line.right, it.x + it.width);
    line.width = line.right - line.x;
    line.fontSize = Math.max(line.fontSize, it.fontSize);
  }
  return lines
    .map(({ right: _right, ...l }) => ({ ...l, text: l.text.replace(/\s+/g, ' ').trim() }))
    .filter((l) => l.text);
}

/** OCR lines (pixels of a render at `scale`) in page points */
export function ocrToLines(ocr: OcrLine[], scale: number, minConfidence = 30): TextLine[] {
  return ocr
    .filter((l) => l.confidence >= minConfidence)
    .map((l) => {
      const top = l.y0 / scale;
      const baseline = l.baseline / scale;
      // Tall letters reach ~0.72 em above the baseline
      const fontSize = Math.min(72, Math.max(5, (baseline - top) / 0.72));
      return {
        text: l.text.replace(/\s+/g, ' ').trim(),
        x: l.x0 / scale,
        top,
        width: (l.x1 - l.x0) / scale,
        height: (l.y1 - l.y0) / scale,
        baseline,
        fontSize,
        family: 'sans' as FontFamily,
      };
    })
    .filter((l) => l.text);
}

/**
 * Paper and ink colour around/inside a box of a rendered page (box in canvas pixels).
 * Paper = median of a ring just outside the box; ink = the pixels inside that differ most.
 */
export function sampleColors(ctx: CanvasRenderingContext2D, box: { x: number; y: number; w: number; h: number }): { bg: RGB; fg: RGB } {
  const { width: W, height: H } = ctx.canvas;
  const pad = 3;
  const x0 = Math.max(0, Math.floor(box.x - pad));
  const y0 = Math.max(0, Math.floor(box.y - pad));
  const x1 = Math.min(W, Math.ceil(box.x + box.w + pad));
  const y1 = Math.min(H, Math.ceil(box.y + box.h + pad));
  if (x1 <= x0 || y1 <= y0) return { bg: { r: 1, g: 1, b: 1 }, fg: { r: 0, g: 0, b: 0 } };
  const data = ctx.getImageData(x0, y0, x1 - x0, y1 - y0).data;
  const w = x1 - x0;

  const ring: number[][] = [[], [], []];
  const inner: [number, number, number][] = [];
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = ((y - y0) * w + (x - x0)) * 4;
      const onRing = x < box.x || x >= box.x + box.w || y < box.y || y >= box.y + box.h;
      if (onRing) {
        ring[0].push(data[i]);
        ring[1].push(data[i + 1]);
        ring[2].push(data[i + 2]);
      } else {
        inner.push([data[i], data[i + 1], data[i + 2]]);
      }
    }
  }
  const median = (a: number[]) => (a.length ? a.sort((p, q) => p - q)[a.length >> 1] : 255);
  const bg = [median(ring[0]), median(ring[1]), median(ring[2])];

  const dist = (p: [number, number, number]) => Math.abs(p[0] - bg[0]) + Math.abs(p[1] - bg[1]) + Math.abs(p[2] - bg[2]);
  const max = inner.reduce((m, p) => Math.max(m, dist(p)), 0);
  const ink = inner.filter((p) => dist(p) >= max * 0.6);
  const fg = ink.length
    ? [0, 1, 2].map((c) => ink.reduce((s, p) => s + p[c], 0) / ink.length)
    : [0, 0, 0];
  return {
    bg: { r: bg[0] / 255, g: bg[1] / 255, b: bg[2] / 255 },
    fg: { r: fg[0] / 255, g: fg[1] / 255, b: fg[2] / 255 },
  };
}

export const toCss = (c: RGB) => `rgb(${Math.round(c.r * 255)}, ${Math.round(c.g * 255)}, ${Math.round(c.b * 255)})`;

const FONT_NAMES: Record<FontFamily, [StandardFonts, StandardFonts]> = {
  sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
  serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
  mono: [StandardFonts.Courier, StandardFonts.CourierBold],
};
const CSS_FAMILY: Record<FontFamily, string> = { sans: 'Helvetica, Arial, sans-serif', serif: '"Times New Roman", Times, serif', mono: '"Courier New", monospace' };
export const cssFontFamily = (f: FontFamily) => CSS_FAMILY[f];

/** Text the standard PDF fonts can't encode (Hindi, Bengali…) becomes a transparent PNG with known baseline */
function textToPng(text: string, size: number, family: FontFamily, bold: boolean, color: RGB): { url: string; width: number; ascent: number; height: number } {
  const s = 4; // render at 4x for print-sharp edges
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d')!;
  const font = `${bold ? 'bold ' : ''}${size * s}px ${CSS_FAMILY[family]}`;
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(text).width) + 2 * s;
  const ascent = size * 1.15;
  const height = size * 1.55;
  canvas.width = width;
  canvas.height = Math.ceil(height * s);
  ctx.font = font;
  ctx.fillStyle = toCss(color);
  ctx.textBaseline = 'alphabetic';
  ctx.fillText(text, s, ascent * s);
  const url = canvas.toDataURL('image/png');
  canvas.width = 0;
  canvas.height = 0;
  return { url, width: width / s, ascent, height };
}

type UserItem = { str: string; x: number; y: number; ex: number; ey: number };

/** Cover rectangles of a page's edits in PDF user space */
function userBoxes(page: PDFPage, pageEdits: PdfEdit[]): UserBox[] {
  const view = visualFrame(page);
  return pageEdits
    .filter((e) => e.cover)
    .map((e) => {
      const { x, y, w, h } = e.cover!;
      const corners = [view.toPdf(x, view.height - y), view.toPdf(x + w, view.height - y - h)];
      return {
        x0: Math.min(corners[0].x, corners[1].x),
        y0: Math.min(corners[0].y, corners[1].y),
        x1: Math.max(corners[0].x, corners[1].x),
        y1: Math.max(corners[0].y, corners[1].y),
      };
    });
}

const startsIn = (it: UserItem, boxes: UserBox[]) => boxes.some((b) => it.x >= b.x0 - 0.5 && it.x <= b.x1 + 0.5 && it.y >= b.y0 - 0.5 && it.y <= b.y1 + 0.5);

export interface ApplyEditsResult {
  bytes: Uint8Array;
  /** Pages saved as images, either on request or because old text couldn't be removed safely */
  flattened: number[];
}

/**
 * Write edits into the PDF. The replaced text is removed from digital pages; the result is
 * then checked with pdf.js, and any page that would still hide old text under an edit (or
 * lost text it shouldn't have) is replaced by an image of itself. With `flattenPages`, every
 * edited page is saved as an image (also hides the covered pixels of scans for good).
 */
export async function applyPdfEdits(bytes: ArrayBuffer | Uint8Array, edits: PdfEdit[], flattenPages = false): Promise<ApplyEditsResult> {
  logger.time('ApplyPdfEdits');
  const editedPages = [...new Set(edits.map((e) => e.pageIndex))];
  const source = await openPdf(bytes);
  const before = new Map<number, UserItem[]>();
  try {
    for (const i of editedPages) before.set(i, await source.userTextItems(i + 1));
  } finally {
    source.close();
  }

  let out = await writeEdits(bytes, edits, before, new Set());

  // Verify: nothing outside the edited boxes may disappear, and no old text may hide inside them
  const check = await openPdf(out);
  const damaged = new Set<number>();
  const toFlatten = new Set<number>(flattenPages ? editedPages : []);
  try {
    const probe = await PDFDocument.load(out, { updateMetadata: false });
    for (const i of editedPages) {
      const pageEdits = edits.filter((e) => e.pageIndex === i);
      const boxes = userBoxes(probe.getPage(i), pageEdits);
      const after = await check.userTextItems(i + 1);
      const kept = (before.get(i) ?? []).filter((it) => !startsIn(it, boxes));
      const lost = kept.some((it) => !after.some((a) => a.str === it.str && Math.abs(a.x - it.x) < 1 && Math.abs(a.y - it.y) < 1));
      const newText = pageEdits.map((e) => e.text).join('\n');
      // Lines we drew as real text (other scripts are drawn as images and add no text items)
      const drawnLines = pageEdits.flatMap((e) => e.text.split('\n')).filter((l) => l.trim() && /^[\x20-\xFF]*$/.test(l)).length;
      const inBoxes = after.filter((a) => startsIn(a, boxes));
      // Old text left behind shows up as text we didn't write, or as more text runs than we drew
      // (e.g. "Total 500" still hiding under a new "Total 5000")
      const stale = inBoxes.length > drawnLines || inBoxes.some((a) => !newText.includes(a.str.trim()));
      if (lost) damaged.add(i);
      if (lost || stale) toFlatten.add(i);
    }
  } finally {
    check.close();
  }
  if (damaged.size) {
    logger.warn('PdfEdit', `Text removal unsafe on pages ${[...damaged].join(',')}; using flattened pages`);
    out = await writeEdits(bytes, edits, before, damaged);
  }
  if (toFlatten.size) out = await flatten(out, [...toFlatten]);
  logger.timeEnd('PdfEdit', 'ApplyPdfEdits');
  return { bytes: out, flattened: [...toFlatten].sort((a, b) => a - b) };
}

async function writeEdits(bytes: ArrayBuffer | Uint8Array, edits: PdfEdit[], items: Map<number, UserItem[]>, skipRemoval: Set<number>): Promise<Uint8Array> {
  const pdfDoc = await loadPdfForEditing(bytes);
  const pages = pdfDoc.getPages();

  // Take the replaced text out of the page first (before anything is drawn on top)
  for (const [i, pageItems] of items) {
    if (skipRemoval.has(i) || !pages[i]) continue;
    removeTextInBoxes(pdfDoc, pages[i], userBoxes(pages[i], edits.filter((e) => e.pageIndex === i)), pageItems);
  }
  const fonts = new Map<string, PDFFont>();
  const fontFor = async (family: FontFamily, bold: boolean) => {
    const key = `${family}${bold}`;
    if (!fonts.has(key)) fonts.set(key, await pdfDoc.embedFont(FONT_NAMES[family][bold ? 1 : 0]));
    return fonts.get(key)!;
  };

  for (const e of edits) {
    const page = pages[e.pageIndex];
    if (!page) continue;
    const view = visualFrame(page);
    if (e.cover) {
      const { x, y, w, h } = e.cover;
      page.drawRectangle({ ...view.toPdf(x, view.height - y - h), width: w, height: h, color: rgb(e.bg.r, e.bg.g, e.bg.b), rotate: view.rotate, borderWidth: 0 });
    }
    const font = await fontFor(e.family, e.bold);
    const lines = e.text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (!line.trim()) continue;
      const baseline = e.baseline + i * e.fontSize * 1.2;
      if (canEncode(font, line)) {
        page.drawText(line, { ...view.toPdf(e.x, view.height - baseline), size: e.fontSize, font, color: rgb(e.color.r, e.color.g, e.color.b), rotate: view.rotate });
      } else {
        const png = textToPng(line, e.fontSize, e.family, e.bold, e.color);
        const img = await pdfDoc.embedPng(png.url);
        const top = baseline - png.ascent;
        page.drawImage(img, { ...view.toPdf(e.x, view.height - top - png.height), width: png.width, height: png.height, rotate: view.rotate });
      }
    }
  }

  return pdfDoc.save();
}

/** Replace the given pages with high-resolution images of themselves */
async function flatten(bytes: Uint8Array, pageIndices: number[]): Promise<Uint8Array> {
  const src = await PDFDocument.load(bytes, { updateMetadata: false });
  const doc = await openPdf(bytes);
  try {
    for (const index of pageIndices.sort((a, b) => b - a)) {
      const { width, height } = await doc.pageSize(index + 1);
      // ~200 dpi keeps small print readable
      const rendered = await doc.render(index + 1, 200 / 72, 'jpeg');
      const img = await src.embedJpg(rendered.dataUrl);
      src.removePage(index);
      const page = src.insertPage(index, [width, height]);
      page.drawImage(img, { x: 0, y: 0, width, height });
    }
  } finally {
    doc.close();
  }
  return src.save();
}
