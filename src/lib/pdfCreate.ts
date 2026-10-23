import { PDFDocument, rgb, StandardFonts, PageSizes } from 'pdf-lib';
import type { PDFFont } from 'pdf-lib';
import { logger } from '../core/logger';
import { ensureJpegOrPngDataUrl, loadPdfForEditing, visualFrame } from './pdfEngine';

export interface TextToPdfOptions {
  title?: string;
  body: string;
  font: 'sans' | 'serif' | 'mono';
  fontSize: number;
  pageSize: 'a4' | 'letter';
  margin: number; // points
  lineSpacing: number; // multiplier, e.g. 1.4
  pageNumbers: boolean;
  author?: string;
}

/**
 * Greedy word-wrap using a caller supplied width measure. Long words are hard-broken.
 */
export function wrapText(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n')) {
    if (paragraph.trim() === '') {
      lines.push('');
      continue;
    }
    let line = '';
    for (const word of paragraph.split(/(\s+)/)) {
      if (word === '') continue;
      const candidate = line + word;
      if (measure(candidate) <= maxWidth) {
        line = candidate;
        continue;
      }
      if (line.trim() !== '') lines.push(line.trimEnd());
      line = /^\s+$/.test(word) ? '' : word;
      // Hard-break words wider than the line
      while (line.length > 1 && measure(line) > maxWidth) {
        let cut = line.length - 1;
        while (cut > 1 && measure(line.slice(0, cut)) > maxWidth) cut--;
        lines.push(line.slice(0, cut));
        line = line.slice(cut);
      }
    }
    lines.push(line.trimEnd());
  }
  return lines;
}

function getPageDims(pageSize: 'a4' | 'letter'): [number, number] {
  return pageSize === 'letter'
    ? [PageSizes.Letter[0], PageSizes.Letter[1]]
    : [PageSizes.A4[0], PageSizes.A4[1]];
}

/** True when every character can be encoded by a standard (WinAnsi) PDF font */
export function canEncode(font: PDFFont, text: string): boolean {
  for (const ch of new Set(text.replace(/[\r\n\t]/g, ''))) {
    try {
      font.encodeText(ch);
    } catch {
      return false;
    }
  }
  return true;
}

/**
 * Create a PDF from plain text. Uses real (selectable) PDF text for Latin scripts and
 * falls back to high-resolution canvas rendering for scripts the standard PDF fonts
 * cannot encode (Bengali, Hindi, Arabic, CJK, emoji...).
 */
export async function textToPDF(options: TextToPdfOptions): Promise<{ bytes: Uint8Array; pageCount: number; selectableText: boolean }> {
  logger.time('TextToPDF');
  try {
    const pdfDoc = await PDFDocument.create();
    const [regularName, boldName] = {
      sans: [StandardFonts.Helvetica, StandardFonts.HelveticaBold],
      serif: [StandardFonts.TimesRoman, StandardFonts.TimesRomanBold],
      mono: [StandardFonts.Courier, StandardFonts.CourierBold],
    }[options.font];
    const font = await pdfDoc.embedFont(regularName);
    const boldFont = await pdfDoc.embedFont(boldName);

    if (options.title) pdfDoc.setTitle(options.title);
    if (options.author) pdfDoc.setAuthor(options.author);
    pdfDoc.setCreator('DocuCraft PDF');

    const selectableText = canEncode(font, `${options.title || ''}${options.body}`);
    if (selectableText) {
      drawTextPagesVector(pdfDoc, options, font, boldFont);
    } else {
      await drawTextPagesRaster(pdfDoc, options);
    }

    const bytes = await pdfDoc.save();
    logger.timeEnd('PdfCreate', 'TextToPDF');
    return { bytes, pageCount: pdfDoc.getPageCount(), selectableText };
  } catch (err) {
    logger.error('PdfCreate', 'Error creating PDF from text', err);
    throw err;
  }
}

function drawTextPagesVector(pdfDoc: PDFDocument, options: TextToPdfOptions, font: PDFFont, boldFont: PDFFont) {
  const [pageW, pageH] = getPageDims(options.pageSize);
  const { margin, fontSize } = options;
  const lineHeight = fontSize * options.lineSpacing;
  const maxWidth = pageW - margin * 2;
  const footerSpace = options.pageNumbers ? fontSize + 12 : 0;
  const color = rgb(0.1, 0.1, 0.12);

  let page = pdfDoc.addPage([pageW, pageH]);
  let y = pageH - margin;

  if (options.title) {
    const titleSize = Math.round(fontSize * 1.6);
    for (const line of wrapText(options.title, maxWidth, (s) => boldFont.widthOfTextAtSize(s, titleSize))) {
      y -= titleSize;
      page.drawText(line, { x: margin, y, size: titleSize, font: boldFont, color });
      y -= titleSize * 0.35;
    }
    y -= titleSize * 0.6;
  }

  for (const line of wrapText(options.body, maxWidth, (s) => font.widthOfTextAtSize(s, fontSize))) {
    if (y - lineHeight < margin + footerSpace) {
      page = pdfDoc.addPage([pageW, pageH]);
      y = pageH - margin;
    }
    y -= lineHeight;
    if (line) page.drawText(line, { x: margin, y, size: fontSize, font, color });
  }

  if (options.pageNumbers) {
    const pages = pdfDoc.getPages();
    const size = Math.max(8, fontSize - 2);
    pages.forEach((p, i) => {
      const label = `${i + 1} / ${pages.length}`;
      const w = font.widthOfTextAtSize(label, size);
      p.drawText(label, { x: (pageW - w) / 2, y: margin / 2, size, font, color: rgb(0.45, 0.45, 0.5) });
    });
  }
}

async function drawTextPagesRaster(pdfDoc: PDFDocument, options: TextToPdfOptions) {
  const [pageW, pageH] = getPageDims(options.pageSize);
  const scale = 3; // ~216 DPI keeps text crisp when printed
  const cssFont = { sans: 'sans-serif', serif: 'serif', mono: 'monospace' }[options.font];
  const { margin, fontSize } = options;
  const lineHeight = fontSize * options.lineSpacing;
  const maxWidth = pageW - margin * 2;
  const footerSpace = options.pageNumbers ? fontSize + 12 : 0;

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  // Lay out everything first so the page total is known for numbering
  type Line = { text: string; bold: boolean; size: number; y: number };
  const pages: Line[][] = [[]];
  let y = margin;

  if (options.title) {
    const titleSize = Math.round(fontSize * 1.6);
    ctx.font = `bold ${titleSize}px ${cssFont}`;
    for (const line of wrapText(options.title, maxWidth, (s) => ctx.measureText(s).width)) {
      y += titleSize;
      pages[0].push({ text: line, bold: true, size: titleSize, y });
      y += titleSize * 0.35;
    }
    y += titleSize * 0.6;
  }

  ctx.font = `${fontSize}px ${cssFont}`;
  for (const line of wrapText(options.body, maxWidth, (s) => ctx.measureText(s).width)) {
    if (y + lineHeight > pageH - margin - footerSpace) {
      pages.push([]);
      y = margin;
    }
    y += lineHeight;
    pages[pages.length - 1].push({ text: line, bold: false, size: fontSize, y });
  }

  canvas.width = Math.round(pageW * scale);
  canvas.height = Math.round(pageH * scale);

  try {
    for (let i = 0; i < pages.length; i++) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = '#1a1a1f';
      for (const line of pages[i]) {
        ctx.font = `${line.bold ? 'bold ' : ''}${line.size}px ${cssFont}`;
        if (line.text) ctx.fillText(line.text, margin, line.y);
      }
      if (options.pageNumbers) {
        const label = `${i + 1} / ${pages.length}`;
        ctx.font = `${Math.max(8, fontSize - 2)}px ${cssFont}`;
        ctx.fillStyle = '#707080';
        ctx.fillText(label, (pageW - ctx.measureText(label).width) / 2, pageH - margin / 2);
      }
      const img = await pdfDoc.embedJpg(canvas.toDataURL('image/jpeg', 0.9));
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawImage(img, { x: 0, y: 0, width: pageW, height: pageH });
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export interface ImagePlacement {
  pageIndex: number; // 0-indexed
  dataUrl: string; // PNG (transparent) or JPEG
  /** Position & size as fractions (0..1) of the page as DISPLAYED (rotation applied), origin top-left */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Stamp images (signatures, initials, date stamps) onto PDF pages.
 * Placements are in displayed-page fractions and are mapped into unrotated PDF user
 * space, so stamps land where the user put them even on rotated pages.
 */
export async function stampImagesOnPDF(pdfBuffer: ArrayBuffer, placements: ImagePlacement[]): Promise<Uint8Array> {
  logger.time('StampImages');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const pages = pdfDoc.getPages();
    const embedCache = new Map<string, Awaited<ReturnType<PDFDocument['embedPng']>>>();

    for (const p of placements) {
      const page = pages[p.pageIndex];
      if (!page) continue;

      let img = embedCache.get(p.dataUrl);
      if (!img) {
        const safe = await ensureJpegOrPngDataUrl(p.dataUrl);
        img = safe.startsWith('data:image/png') ? await pdfDoc.embedPng(safe) : await pdfDoc.embedJpg(safe);
        embedCache.set(p.dataUrl, img);
      }

      const view = visualFrame(page);
      const width = p.width * view.width;
      const height = p.height * view.height;
      // Bottom-left corner of the stamp (placements use a top-left origin)
      const { x, y } = view.toPdf(p.x * view.width, view.height - p.y * view.height - height);
      page.drawImage(img, { x, y, width, height, rotate: view.rotate });
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfCreate', 'StampImages');
    return saved;
  } catch (err) {
    logger.error('PdfCreate', 'Error stamping images on PDF', err);
    throw err;
  }
}
