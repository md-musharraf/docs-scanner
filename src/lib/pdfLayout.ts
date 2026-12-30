import { PDFDocument, PageSizes, StandardFonts, rgb, degrees } from 'pdf-lib';
import { ensureJpegOrPngDataUrl, loadPdfForEditing, visualFrame } from './pdfEngine';
import { logger } from '../core/logger';

export interface IdCardPdfOptions {
  frontDataUrl: string;
  backDataUrl?: string;
  layout: 'stacked' | 'side_by_side';
  /** Card width in mm (standard CR80 / Aadhaar / PAN = 85.6mm; bigger = easier to read) */
  cardWidthMm?: number;
  border?: boolean;
  watermarkText?: string;
  /** Optional header label printed at top of the sheet */
  title?: string;
  pageSize?: 'a4' | 'letter';
}

const MM_TO_PT = 72 / 25.4;

/**
 * Create a clean printable A4/Letter PDF holding Front & Back of an ID card
 * (e.g., Aadhaar, PAN, Driving License) with optional dashed cut border & KYC watermark.
 */
export async function createIdCardPDF(options: IdCardPdfOptions): Promise<Uint8Array> {
  logger.time('CreateIdCardPDF');
  try {
    const pdfDoc = await PDFDocument.create();
    const [pageW, pageH] = options.pageSize === 'letter' ? PageSizes.Letter : PageSizes.A4;
    const page = pdfDoc.addPage([pageW, pageH]);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const safeFront = await ensureJpegOrPngDataUrl(options.frontDataUrl);
    const frontImg = safeFront.startsWith('data:image/png')
      ? await pdfDoc.embedPng(safeFront)
      : await pdfDoc.embedJpg(safeFront);

    let backImg: typeof frontImg | null = null;
    if (options.backDataUrl) {
      const safeBack = await ensureJpegOrPngDataUrl(options.backDataUrl);
      backImg = safeBack.startsWith('data:image/png')
        ? await pdfDoc.embedPng(safeBack)
        : await pdfDoc.embedJpg(safeBack);
    }

    const baseCardW = Math.min(pageW - 60, (options.cardWidthMm ?? 110) * MM_TO_PT);
    const aspectOf = (img: typeof frontImg) => img.height / Math.max(1, img.width);

    if (options.title?.trim()) {
      const title = options.title.trim();
      const size = 13;
      const w = font.widthOfTextAtSize(title, size);
      page.drawText(title, {
        x: (pageW - w) / 2,
        y: pageH - 42,
        size,
        font,
        color: rgb(0.2, 0.23, 0.28),
      });
    }

    const gap = 28;
    const drawCard = (img: typeof frontImg, x: number, y: number, w: number, h: number) => {
      if (options.border) {
        page.drawRectangle({
          x: x - 6,
          y: y - 6,
          width: w + 12,
          height: h + 12,
          borderColor: rgb(0.55, 0.58, 0.65),
          borderWidth: 1,
          borderDashArray: [5, 4],
          color: rgb(1, 1, 1),
        });
      }
      page.drawImage(img, { x, y, width: w, height: h });
    };

    if (!backImg) {
      const h = baseCardW * aspectOf(frontImg);
      const maxH = pageH - 140;
      const finalH = Math.min(h, maxH);
      const finalW = finalH / aspectOf(frontImg);
      drawCard(frontImg, (pageW - finalW) / 2, (pageH - finalH) / 2, finalW, finalH);
    } else if (options.layout === 'side_by_side') {
      const maxEachW = (pageW - 72 - gap) / 2;
      const w = Math.min(baseCardW, maxEachW);
      const h1 = w * aspectOf(frontImg);
      const h2 = w * aspectOf(backImg);
      const maxH = Math.max(h1, h2);
      const startX = (pageW - (w * 2 + gap)) / 2;
      const baseY = (pageH - maxH) / 2;
      drawCard(frontImg, startX, baseY + (maxH - h1) / 2, w, h1);
      drawCard(backImg, startX + w + gap, baseY + (maxH - h2) / 2, w, h2);
    } else {
      const maxEachH = (pageH - 140 - gap) / 2;
      const w1 = Math.min(baseCardW, maxEachH / aspectOf(frontImg));
      const h1 = w1 * aspectOf(frontImg);
      const w2 = Math.min(baseCardW, maxEachH / aspectOf(backImg));
      const h2 = w2 * aspectOf(backImg);
      const totalH = h1 + h2 + gap;
      const topY = (pageH + totalH) / 2;
      drawCard(frontImg, (pageW - w1) / 2, topY - h1, w1, h1);
      drawCard(backImg, (pageW - w2) / 2, topY - h1 - gap - h2, w2, h2);
    }

    if (options.watermarkText?.trim()) {
      const wm = options.watermarkText.trim();
      const wmSize = 24;
      const wmW = font.widthOfTextAtSize(wm, wmSize);
      const stepY = 180;
      for (let y = 130; y < pageH - 80; y += stepY) {
        page.drawText(wm, {
          x: (pageW - wmW * Math.cos((-25 * Math.PI) / 180)) / 2,
          y,
          size: wmSize,
          font,
          color: rgb(0.45, 0.45, 0.5),
          opacity: 0.22,
          rotate: degrees(-25),
        });
      }
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfLayout', 'CreateIdCardPDF');
    return saved;
  } catch (err) {
    logger.error('PdfLayout', 'Error creating ID Card PDF', err);
    throw err;
  }
}

export interface NUpPdfOptions {
  perSheet: 2 | 4;
  pageSize: 'a4' | 'letter';
  orientation: 'portrait' | 'landscape';
  margin?: number;
  gap?: number;
  border?: boolean;
}

/**
 * Combine multiple PDF pages onto each output sheet (2-up or 4-up) for handouts and saving paper.
 */
export async function createNUpPDF(pdfBuffer: ArrayBuffer | Uint8Array, options: NUpPdfOptions): Promise<Uint8Array> {
  logger.time('CreateNUpPDF');
  try {
    const sourceDoc = await loadPdfForEditing(pdfBuffer);
    const total = sourceDoc.getPageCount();
    if (total === 0) throw new Error('PDF has no pages');

    const outDoc = await PDFDocument.create();
    const baseDims = options.pageSize === 'letter' ? PageSizes.Letter : PageSizes.A4;
    const sheetW = options.orientation === 'landscape' ? baseDims[1] : baseDims[0];
    const sheetH = options.orientation === 'landscape' ? baseDims[0] : baseDims[1];

    const cols = options.perSheet === 2
      ? (options.orientation === 'landscape' ? 2 : 1)
      : 2;
    const rows = options.perSheet === 2
      ? (options.orientation === 'landscape' ? 1 : 2)
      : 2;

    const margin = options.margin ?? 20;
    const gap = options.gap ?? 14;
    const cellW = Math.max(20, (sheetW - margin * 2 - gap * (cols - 1)) / cols);
    const cellH = Math.max(20, (sheetH - margin * 2 - gap * (rows - 1)) / rows);

    const embeddedPages = await outDoc.embedPdf(sourceDoc, sourceDoc.getPageIndices());
    const sourcePages = sourceDoc.getPages();

    for (let i = 0; i < total; i += options.perSheet) {
      const sheet = outDoc.addPage([sheetW, sheetH]);
      for (let slot = 0; slot < options.perSheet && i + slot < total; slot++) {
        const srcIdx = i + slot;
        const srcPage = sourcePages[srcIdx];
        const embedded = embeddedPages[srcIdx];
        const view = visualFrame(srcPage);

        const col = slot % cols;
        const row = Math.floor(slot / cols);
        const cellX = margin + col * (cellW + gap);
        const cellY = sheetH - margin - (row + 1) * cellH - row * gap;

        const scale = Math.min(cellW / view.width, cellH / view.height);
        const drawW = view.width * scale;
        const drawH = view.height * scale;
        const dx = cellX + (cellW - drawW) / 2;
        const dy = cellY + (cellH - drawH) / 2;

        if (options.border) {
          sheet.drawRectangle({
            x: dx,
            y: dy,
            width: drawW,
            height: drawH,
            borderColor: rgb(0.75, 0.78, 0.82),
            borderWidth: 0.75,
          });
        }

        // PDF /Rotate is clockwise; pdf-lib rotate is counter-clockwise around (x, y)
        const rot = ((srcPage.getRotation().angle % 360) + 360) % 360;
        const rawW = srcPage.getCropBox().width * scale;
        const rawH = srcPage.getCropBox().height * scale;
        let ox = dx;
        let oy = dy;
        let drawAngle = 0;
        if (rot === 90) {
          ox = dx;
          oy = dy + drawH;
          drawAngle = -90;
        } else if (rot === 180) {
          ox = dx + drawW;
          oy = dy + drawH;
          drawAngle = 180;
        } else if (rot === 270) {
          ox = dx + drawW;
          oy = dy;
          drawAngle = 90;
        }

        sheet.drawPage(embedded, {
          x: ox,
          y: oy,
          width: rawW,
          height: rawH,
          rotate: degrees(drawAngle),
        });
      }
    }

    const saved = await outDoc.save();
    logger.timeEnd('PdfLayout', 'CreateNUpPDF');
    return saved;
  } catch (err) {
    logger.error('PdfLayout', 'Error creating N-Up PDF', err);
    throw err;
  }
}
