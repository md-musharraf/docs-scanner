import { Util } from 'pdfjs-dist';
import { loadPdfDocument } from './pdfRenderer';
import { logger } from '../core/logger';

export interface PageText {
  pageNumber: number;
  text: string;
}

/**
 * Extract the text layer of every page, rebuilding line breaks from glyph positions.
 * Scanned (image-only) pages return empty text.
 */
export async function extractPdfText(
  data: ArrayBuffer | Uint8Array,
  onProgress?: (current: number, total: number) => void
): Promise<PageText[]> {
  const loadingTask = loadPdfDocument(data);
  try {
    const pdf = await loadingTask.promise;
    const pages: PageText[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      // Lines are compared as the reader sees the page, so text on /Rotate'd pages keeps its lines
      const view = page.getViewport({ scale: 1 }).transform;
      let text = '';
      let lastY: number | null = null;
      let lastHeight = 0;
      let lastEnd = 0;
      let eol = false;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const [, , , , x, y] = Util.transform(view, item.transform);
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          if (!text.endsWith('\n')) text += '\n';
          // A jump of more than ~2 lines means a blank line / new paragraph
          if (lastHeight > 0 && Math.abs(y - lastY) > lastHeight * 2.2 && !text.endsWith('\n\n')) text += '\n';
        } else if (eol) {
          // pdf.js flags false line ends in rotated text (OCR layers): same line, further right = a space
          text += x >= lastEnd - 1 ? (/\s$/.test(text) ? '' : ' ') : '\n';
        }
        text += item.str;
        eol = item.hasEOL;
        lastEnd = x + item.width;
        lastY = y;
        if (item.height > 0) lastHeight = item.height;
      }
      pages.push({ pageNumber: i, text: text.replace(/\n{3,}/g, '\n\n').trim() });
      page.cleanup();
      onProgress?.(i, pdf.numPages);
    }
    return pages;
  } catch (err) {
    logger.error('PdfText', 'Text extraction failed', err);
    throw err;
  } finally {
    loadingTask.destroy();
  }
}

export interface PdfSearchMatch {
  pageNumber: number;
  matchIndex: number;
  snippet: string;
}

/** Case-insensitive search across extracted PDF pages, returning page numbers and short snippets */
export function searchPdfPages(pages: PageText[], query: string): PdfSearchMatch[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: PdfSearchMatch[] = [];
  for (const page of pages) {
    const flat = page.text.replace(/\s+/g, ' ');
    const lower = flat.toLowerCase();
    let idx = 0;
    let count = 0;
    while ((idx = lower.indexOf(q, idx)) !== -1) {
      const start = Math.max(0, idx - 28);
      const end = Math.min(flat.length, idx + q.length + 36);
      const prefix = start > 0 ? '…' : '';
      const suffix = end < flat.length ? '…' : '';
      matches.push({
        pageNumber: page.pageNumber,
        matchIndex: count++,
        snippet: `${prefix}${flat.slice(start, end)}${suffix}`,
      });
      idx += q.length;
    }
  }
  return matches;
}
