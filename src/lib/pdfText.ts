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
      let text = '';
      let lastY: number | null = null;
      let lastHeight = 0;
      for (const item of content.items) {
        if (!('str' in item)) continue;
        const y = item.transform[5];
        if (lastY !== null && Math.abs(y - lastY) > 2) {
          if (!text.endsWith('\n')) text += '\n';
          // A jump of more than ~2 lines means a blank line / new paragraph
          if (lastHeight > 0 && Math.abs(y - lastY) > lastHeight * 2.2 && !text.endsWith('\n\n')) text += '\n';
        }
        text += item.str;
        if (item.hasEOL) text += '\n';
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
