import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { RenderedPage } from '../core/types';
import { APP_CONFIG } from '../core/constants';
import { logger } from '../core/logger';
import { disposeCanvas } from '../utils/geometry';

export type { RenderedPage };

// Set up offline worker
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

// Files pdf.js fetches while rendering: decoders for scanned pages (CCITT fax, JBIG2, JPEG 2000),
// colour management, and the Symbol/ZapfDingbats fonts (form check boxes). vite.config.ts ships them.
const PDFJS_DATA = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : `${import.meta.env.BASE_URL}pdfjs/`;

/** Open a PDF with pdf.js. It takes over (detaches) the buffer it's given, so it gets a copy. */
export function loadPdfDocument(data: ArrayBuffer | Uint8Array) {
  return pdfjsLib.getDocument({
    data: data instanceof Uint8Array ? data.slice() : new Uint8Array(data.slice(0)),
    wasmUrl: `${PDFJS_DATA}wasm/`,
    iccUrl: `${PDFJS_DATA}iccs/`,
    standardFontDataUrl: `${PDFJS_DATA}standard_fonts/`,
  });
}

/**
 * Get total number of pages in a PDF file with resource cleanup
 */
export async function getPdfPageCount(data: ArrayBuffer | Uint8Array): Promise<number> {
  const loadingTask = loadPdfDocument(data);
  try {
    const pdf = await loadingTask.promise;
    const count = pdf.numPages;
    return count;
  } catch (err) {
    logger.error('PdfRenderer', 'Error getting PDF page count', err);
    throw err;
  } finally {
    loadingTask.destroy();
  }
}

/** Draw one page onto a new canvas (caller disposes it); `extraRotation` turns it on top of its own /Rotate */
async function renderPageCanvas(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale: number,
  extraRotation = 0
): Promise<HTMLCanvasElement> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale, rotation: (page.rotate + extraRotation) % 360 });
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas 2D context not available');
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  try {
    await page.render({
      canvasContext: context,
      viewport,
      canvas: canvas as unknown as HTMLCanvasElement,
      intent: 'print',
    }).promise;
    return canvas;
  } catch (err) {
    disposeCanvas(canvas);
    throw err;
  }
}

async function renderLoadedPage(
  pdf: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale: number,
  format: 'jpeg' | 'png',
  extraRotation = 0,
  jpegQuality: number = APP_CONFIG.defaultJpegQuality,
  grayscale = false
): Promise<RenderedPage> {
  const canvas = await renderPageCanvas(pdf, pageNumber, scale, extraRotation);
  try {
    if (grayscale) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        const imgData = ctx.getImageData(0, 0, canvas.width, canvas.height);
        const d = imgData.data;
        for (let i = 0; i < d.length; i += 4) {
          const g = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
          d[i] = g;
          d[i + 1] = g;
          d[i + 2] = g;
        }
        ctx.putImageData(imgData, 0, 0);
      }
    }
    const dataUrl = format === 'png'
      ? canvas.toDataURL('image/png')
      : canvas.toDataURL('image/jpeg', Math.min(0.98, Math.max(0.1, jpegQuality)));
    // Exact (fractional) viewport size, so callers can recover the page size in points
    const page = await pdf.getPage(pageNumber);
    const { width, height } = page.getViewport({ scale, rotation: (page.rotate + extraRotation) % 360 });
    return { pageNumber, dataUrl, width, height };
  } finally {
    // Release canvas memory immediately
    disposeCanvas(canvas);
  }
}

/** A run of upright text as seen on the page: points, top-left origin, rotation applied */
export interface VisualTextItem {
  str: string;
  x: number;
  baseline: number;
  width: number;
  fontSize: number;
  ascent: number;
  descent: number;
  family: 'sans' | 'serif' | 'mono';
}

export interface OpenPdf {
  numPages: number;
  /** Visible page size in points (rotation applied) */
  pageSize(pageNumber: number): Promise<{ width: number; height: number }>;
  render(pageNumber: number, scale: number, format?: 'jpeg' | 'png', extraRotation?: number): Promise<RenderedPage>;
  /** Render to a canvas for pixel access (OCR, colour sampling). Dispose it when done. */
  renderCanvas(pageNumber: number, scale: number): Promise<HTMLCanvasElement>;
  /** Text runs that read left-to-right on screen (sideways text is skipped) */
  textItems(pageNumber: number): Promise<VisualTextItem[]>;
  /** Every text run in PDF user space (start and end point), for verifying edits */
  userTextItems(pageNumber: number): Promise<{ str: string; x: number; y: number; ex: number; ey: number }[]>;
  close(): void;
}

async function readUserTextItems(pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number) {
  const page = await pdf.getPage(pageNumber);
  const content = await page.getTextContent();
  const items = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const [a, b, , , x, y] = item.transform;
    const len = Math.hypot(a, b) || 1;
    items.push({ str: item.str, x, y, ex: x + (a / len) * item.width, ey: y + (b / len) * item.width });
  }
  page.cleanup();
  return items;
}

async function readTextItems(pdf: pdfjsLib.PDFDocumentProxy, pageNumber: number): Promise<VisualTextItem[]> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 1 });
  const content = await page.getTextContent();
  const items: VisualTextItem[] = [];
  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) continue;
    const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
    if (tx[0] <= 0 || Math.abs(tx[1]) > Math.abs(tx[0]) * 0.02) continue; // not upright on screen
    const style = content.styles[item.fontName];
    const family = style?.fontFamily === 'monospace' ? 'mono' : style?.fontFamily === 'serif' ? 'serif' : 'sans';
    const fontSize = Math.hypot(tx[2], tx[3]);
    items.push({
      str: item.str,
      x: tx[4],
      baseline: tx[5],
      width: item.width * viewport.scale,
      fontSize,
      ascent: style?.ascent || 0.8,
      descent: style?.descent || -0.2,
      family,
    });
  }
  page.cleanup();
  return items;
}

/**
 * Parse a PDF once and keep it open to render many pages (viewer, signing) without
 * re-reading the whole file on every page turn. Call close() when done.
 */
export async function openPdf(data: ArrayBuffer | Uint8Array): Promise<OpenPdf> {
  const loadingTask = loadPdfDocument(data);
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    pdf = await loadingTask.promise;
  } catch (err) {
    loadingTask.destroy();
    throw err;
  }
  return {
    numPages: pdf.numPages,
    async pageSize(pageNumber) {
      const { width, height } = (await pdf.getPage(pageNumber)).getViewport({ scale: 1 });
      return { width, height };
    },
    render: (pageNumber, scale, format = 'jpeg', extraRotation = 0) =>
      renderLoadedPage(pdf, pageNumber, scale, format, extraRotation),
    renderCanvas: (pageNumber, scale) => renderPageCanvas(pdf, pageNumber, scale),
    textItems: (pageNumber) => readTextItems(pdf, pageNumber),
    userTextItems: (pageNumber) => readUserTextItems(pdf, pageNumber),
    close: () => {
      loadingTask.destroy();
    },
  };
}

/**
 * Render a single page of PDF to an HTML Canvas or Data URL with memory protection
 */
export async function renderPdfPage(
  data: ArrayBuffer | Uint8Array,
  pageNumber: number,
  scale: number = APP_CONFIG.defaultRenderScale,
  format: 'jpeg' | 'png' = 'jpeg'
): Promise<RenderedPage> {
  const loadingTask = loadPdfDocument(data);
  try {
    return await renderLoadedPage(await loadingTask.promise, pageNumber, scale, format);
  } catch (err) {
    logger.error('PdfRenderer', `Error rendering page ${pageNumber}`, err);
    throw err;
  } finally {
    loadingTask.destroy();
  }
}

/**
 * Render all pages of a PDF to images with memory-controlled batching
 */
export async function renderAllPdfPages(
  data: ArrayBuffer | Uint8Array,
  scale: number = APP_CONFIG.highResScale,
  onProgress?: (current: number, total: number) => void,
  format: 'jpeg' | 'png' = 'jpeg',
  jpegQuality: number = APP_CONFIG.defaultJpegQuality,
  grayscale = false
): Promise<RenderedPage[]> {
  logger.time('RenderAllPdfPages');
  const loadingTask = loadPdfDocument(data);
  const pages: RenderedPage[] = [];

  try {
    const pdf = await loadingTask.promise;
    const total = pdf.numPages;

    for (let i = 1; i <= total; i++) {
      pages.push(await renderLoadedPage(pdf, i, scale, format, 0, jpegQuality, grayscale));
      onProgress?.(i, total);
    }

    logger.timeEnd('PdfRenderer', 'RenderAllPdfPages');
    return pages;
  } catch (err) {
    logger.error('PdfRenderer', 'Error rendering all PDF pages', err);
    throw err;
  } finally {
    loadingTask.destroy();
  }
}

/**
 * Render thumbnail for fast preview
 */
export async function renderPdfThumbnail(
  data: ArrayBuffer | Uint8Array,
  pageNumber: number = 1
): Promise<string> {
  try {
    const res = await renderPdfPage(data, pageNumber, APP_CONFIG.thumbnailScale);
    return res.dataUrl;
  } catch (err) {
    logger.warn('PdfRenderer', 'Error rendering thumbnail', err);
    return '';
  }
}
