import { extractPdfText } from './pdfText';
import { openPdf } from './pdfRenderer';
import { recognizeText, recognizeTextLayer, ocrRenderScale } from './ocr';
import type { OcrPsmMode } from './ocr';
import { PDFDocument, rgb } from 'pdf-lib';
import { computeImagePageLayout, ensureJpegOrPngDataUrl, loadPdfForEditing, visualFrame } from './pdfEngine';
import type { ImageToPdfOptions } from '../core/types';
import { docxToBlocks } from './docx';
import { textToBlocks } from './richText';
import type { DocBlock } from './richText';
import { disposeCanvas } from '../utils/geometry';

export type ImportStatus = (message: string, progress?: number) => void;

/** Pages with fewer visible characters than this are treated as scans and read with OCR */
const MIN_TEXT_CHARS = 15;

/**
 * Text of every PDF page. Pages without a text layer (scans, photos saved as PDF) are read
 * with on-device OCR when `ocr` is on. `forceOcr` re-reads even pages with existing text.
 */
export async function readPdfPages(
  data: ArrayBuffer | Uint8Array,
  {
    langs,
    ocr = true,
    forceOcr = false,
    psm,
    preprocess = false,
    onStatus,
  }: {
    langs: string[];
    ocr?: boolean;
    forceOcr?: boolean;
    psm?: OcrPsmMode;
    preprocess?: boolean;
    onStatus?: ImportStatus;
  }
): Promise<{ text: string; ocr: boolean; confidence?: number }[]> {
  onStatus?.('Reading text…');
  const extracted = await extractPdfText(data);
  const needOcr = forceOcr
    ? extracted
    : extracted.filter((p) => p.text.replace(/\s/g, '').length < MIN_TEXT_CHARS);
  if (!ocr || !needOcr.length) return extracted.map((p) => ({ text: p.text, ocr: false }));

  const doc = await openPdf(data);
  try {
    const out: { text: string; ocr: boolean; confidence?: number }[] = [];
    for (const page of extracted) {
      if (!forceOcr && page.text.replace(/\s/g, '').length >= MIN_TEXT_CHARS) {
        out.push({ text: page.text, ocr: false });
        continue;
      }
      const label = `Reading scanned page ${page.pageNumber} of ${extracted.length}`;
      onStatus?.(label, 0);
      const canvas = await doc.renderCanvas(page.pageNumber, ocrRenderScale(await doc.pageSize(page.pageNumber)));
      try {
        const result = await recognizeText(canvas, langs, {
          psm,
          preprocess,
          onProgress: (p) => onStatus?.(label, p),
        });
        const confidence = result.lines.length
          ? Math.round(result.lines.reduce((s, l) => s + l.confidence, 0) / result.lines.length)
          : undefined;
        out.push({ text: result.text, ocr: true, confidence });
      } finally {
        disposeCanvas(canvas);
      }
    }
    return out;
  } finally {
    doc.close();
  }
}

/**
 * Make scanned pages searchable: each page without a text layer gets invisible, selectable
 * OCR text laid exactly over the picture (the page itself is left untouched).
 * Returns the original bytes when every page already has text (unless `forceOcr` is true).
 */
export async function makeSearchablePdf(
  data: Uint8Array,
  {
    langs,
    forceOcr = false,
    psm,
    preprocess = false,
    onStatus,
  }: {
    langs: string[];
    forceOcr?: boolean;
    psm?: OcrPsmMode;
    preprocess?: boolean;
    onStatus?: ImportStatus;
  }
): Promise<{ bytes: Uint8Array; ocrPages: number; totalPages: number }> {
  onStatus?.('Reading text…');
  const extracted = await extractPdfText(data);
  const scans = forceOcr
    ? extracted
    : extracted.filter((p) => p.text.replace(/\s/g, '').length < MIN_TEXT_CHARS);
  if (!scans.length) return { bytes: data, ocrPages: 0, totalPages: extracted.length };

  const pdfDoc = await loadPdfForEditing(data);
  const doc = await openPdf(data);
  try {
    for (const [i, scan] of scans.entries()) {
      const label = `Recognizing page ${scan.pageNumber} (${i + 1} of ${scans.length})`;
      onStatus?.(label, 0);
      const canvas = await doc.renderCanvas(scan.pageNumber, ocrRenderScale(await doc.pageSize(scan.pageNumber)));
      let layer: Uint8Array;
      try {
        layer = await recognizeTextLayer(canvas, langs, {
          psm,
          preprocess,
          onProgress: (p) => onStatus?.(label, p),
        });
      } finally {
        disposeCanvas(canvas);
      }
      // The render is the page as seen (rotation applied); stretch the layer over that view
      const page = pdfDoc.getPage(scan.pageNumber - 1);
      const view = visualFrame(page);
      const [text] = await pdfDoc.embedPdf(layer);
      page.drawPage(text, { ...view.toPdf(0, 0), width: view.width, height: view.height, rotate: view.rotate });
    }
    return { bytes: await pdfDoc.save(), ocrPages: scans.length, totalPages: extracted.length };
  } finally {
    doc.close();
  }
}

/**
 * Convert images straight into a searchable PDF by running OCR on each source image itself
 * (so dark-mode screenshots, margins, and small photos are read cleanly) and overlaying the
 * invisible selectable text layer at the exact image placement on each page.
 */
export async function imagesToSearchablePdf(
  images: { dataUrl: string; width?: number; height?: number }[],
  options: ImageToPdfOptions & {
    langs: string[];
    psm?: OcrPsmMode;
    preprocess?: boolean;
    onStatus?: ImportStatus;
  }
): Promise<{ bytes: Uint8Array; ocrPages: number; totalPages: number }> {
  const pdfDoc = await PDFDocument.create();
  for (let i = 0; i < images.length; i++) {
    const label = `Recognizing image ${i + 1} of ${images.length}`;
    options.onStatus?.(label, 0);

    const safeDataUrl = await ensureJpegOrPngDataUrl(images[i].dataUrl);
    const embeddedImage = safeDataUrl.startsWith('data:image/png')
      ? await pdfDoc.embedPng(safeDataUrl)
      : await pdfDoc.embedJpg(safeDataUrl);

    const layout = computeImagePageLayout(embeddedImage.width, embeddedImage.height, options);
    const page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
    if (options.backgroundColor && options.backgroundColor !== 'white') {
      const bg =
        options.backgroundColor === 'black'
          ? rgb(0.05, 0.05, 0.06)
          : rgb(0.985, 0.968, 0.93);
      page.drawRectangle({ x: 0, y: 0, width: layout.pageWidth, height: layout.pageHeight, color: bg });
    }

    let ocrSource = safeDataUrl;
    let drawRect = { x: layout.x, y: layout.y, width: layout.drawWidth, height: layout.drawHeight };

    const useCover = options.fitMode === 'cover' && options.pageSize !== 'fit';
    if (useCover) {
      const coverCanvas = document.createElement('canvas');
      const targetRatio = layout.availableWidth / layout.availableHeight;
      const imgRatio = embeddedImage.width / embeddedImage.height;
      const tmpImg = new Image();
      await new Promise<void>((resolve, reject) => {
        tmpImg.onload = () => resolve();
        tmpImg.onerror = () => reject(new Error('Failed to load image for cover fit'));
        tmpImg.src = safeDataUrl;
      });
      let sx = 0;
      let sy = 0;
      let sw = tmpImg.naturalWidth;
      let sh = tmpImg.naturalHeight;
      if (imgRatio > targetRatio) {
        sw = Math.round(sh * targetRatio);
        sx = Math.round((tmpImg.naturalWidth - sw) / 2);
      } else {
        sh = Math.round(sw / targetRatio);
        sy = Math.round((tmpImg.naturalHeight - sh) / 2);
      }
      coverCanvas.width = Math.max(1, sw);
      coverCanvas.height = Math.max(1, sh);
      const cctx = coverCanvas.getContext('2d');
      if (!cctx) throw new Error('Canvas context unavailable');
      cctx.fillStyle = '#ffffff';
      cctx.fillRect(0, 0, coverCanvas.width, coverCanvas.height);
      cctx.drawImage(tmpImg, sx, sy, sw, sh, 0, 0, coverCanvas.width, coverCanvas.height);
      ocrSource = coverCanvas.toDataURL('image/jpeg', options.quality ?? 0.92);
      disposeCanvas(coverCanvas);
      const croppedEmbed = await pdfDoc.embedJpg(ocrSource);
      drawRect = { x: layout.margin, y: layout.margin, width: layout.availableWidth, height: layout.availableHeight };
      page.drawImage(croppedEmbed, drawRect);
    } else {
      page.drawImage(embeddedImage, drawRect);
    }

    const layer = await recognizeTextLayer(ocrSource, options.langs, {
      psm: options.psm,
      preprocess: options.preprocess,
      onProgress: (p) => options.onStatus?.(label, p),
    });
    const [text] = await pdfDoc.embedPdf(layer);
    page.drawPage(text, drawRect);
  }
  return { bytes: await pdfDoc.save(), ocrPages: images.length, totalPages: images.length };
}

/**
 * Turn text with hard line wraps (PDF/OCR) into editable paragraphs: wrapped lines are joined,
 * short lines (titles, addresses, list items) keep their breaks, "exam-\nple" becomes "example".
 */
export function reflowParagraph(paragraph: string): string {
  const lines = paragraph.split('\n').map((l) => l.trimEnd());
  const longest = Math.max(...lines.map((l) => l.length));
  let out = lines[0] ?? '';
  for (let i = 1; i < lines.length; i++) {
    const prev = lines[i - 1];
    const wrapped = prev.length >= longest * 0.6 && longest > 30 && !/[:;]$/.test(prev) && !BULLET.test(lines[i]) && !NUMBERED.test(lines[i]);
    if (wrapped && /\w-$/.test(prev)) out = out.slice(0, -1) + lines[i].trimStart();
    else out += (wrapped ? ' ' : '\n') + lines[i].trimStart();
  }
  return out;
}

const BULLET = /^\s*[•●▪◦‣\-–*]\s+/;
const NUMBERED = /^\s*\d{1,3}[.)]\s+/;

export function textToEditableBlocks(text: string): DocBlock[] {
  const blocks: DocBlock[] = [];
  for (const para of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    if (!para.trim()) continue;
    // Lines starting with "•", "-" or "1." become real list items again
    let plain: string[] = [];
    const flush = () => {
      if (plain.length) blocks.push({ type: 'paragraph', style: 'p', align: 'left', runs: [{ text: plain.join('\n') }] });
      plain = [];
    };
    for (const line of reflowParagraph(para.trim()).split('\n')) {
      const ordered = NUMBERED.test(line);
      if (ordered || BULLET.test(line)) {
        flush();
        blocks.push({ type: 'paragraph', style: 'p', align: 'left', runs: [{ text: line.replace(ordered ? NUMBERED : BULLET, '') }], list: { ordered } });
      } else {
        plain.push(line);
      }
    }
    flush();
  }
  return blocks;
}

export const isDocx = (f: File) => /\.docx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const isPdfFile = (f: File) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name);
export const isTextFile = (f: File) => f.type.startsWith('text/') || /\.(txt|md|csv|log)$/i.test(f.name);
export const isImageFile = (f: File) => f.type.startsWith('image/');

/** Open a Word file, PDF (incl. scans), photo or text file as editable blocks */
export async function fileToBlocks(file: File, langs: string[], onStatus?: ImportStatus): Promise<DocBlock[]> {
  if (isDocx(file)) {
    onStatus?.('Opening Word document…');
    return docxToBlocks(await file.arrayBuffer());
  }
  if (isPdfFile(file)) {
    const pages = await readPdfPages(await file.arrayBuffer(), { langs, onStatus });
    const blocks: DocBlock[] = [];
    pages.forEach((page, i) => {
      if (i > 0) blocks.push({ type: 'pagebreak' });
      blocks.push(...textToEditableBlocks(page.text));
    });
    return blocks;
  }
  if (isImageFile(file)) {
    const label = 'Reading text from photo';
    onStatus?.(label, 0);
    const result = await recognizeText(file, langs, (p) => onStatus?.(label, p));
    return textToEditableBlocks(result.text);
  }
  if (isTextFile(file)) {
    // Line breaks in a text file are the author's own; keep them
    return textToBlocks(await file.text());
  }
  throw new Error('This file type can’t be opened in the editor');
}
