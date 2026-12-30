import { PDFDocument, rgb, degrees, StandardFonts, PageSizes } from 'pdf-lib';
import type { PDFPage } from 'pdf-lib';
import type {
  ImageToPdfOptions,
  WatermarkOptions,
  PageNumberOptions,
  PdfMetadataOptions,
  PdfCompressionOptions,
} from '../core/types';
import { logger } from '../core/logger';
import { renderAllPdfPages } from './pdfRenderer';

export type { ImageToPdfOptions, WatermarkOptions, PageNumberOptions, PdfMetadataOptions, PdfCompressionOptions };

/**
 * Load a PDF to edit. PDFs with only an owner password (bank statements, e-bills — they open
 * without a password everywhere) are decrypted first; otherwise their pages would come out
 * blank. Truly locked PDFs throw WrongPasswordError.
 */
export async function loadPdfForEditing(bytes: ArrayBuffer | Uint8Array): Promise<PDFDocument> {
  // updateMetadata: false keeps the document's own Creator/Producer instead of stamping "pdf-lib"
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  if (!doc.isEncrypted) return doc;
  const { unlockPDF } = await import('./pdfSecurity');
  return PDFDocument.load(await unlockPDF(bytes, ''), { updateMetadata: false });
}

/**
 * The page as the reader sees it (/Rotate applied, origin bottom-left of the visible box).
 * `toPdf` maps a point from that view into PDF user space; draw with `rotate` so text and
 * images come out upright on rotated pages too.
 */
export function visualFrame(page: PDFPage) {
  const { x: ox, y: oy, width: W, height: H } = page.getCropBox();
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const sideways = rot === 90 || rot === 270;
  return {
    width: sideways ? H : W,
    height: sideways ? W : H,
    rotate: degrees(rot),
    toPdf(vx: number, vy: number) {
      if (rot === 90) return { x: ox + W - vy, y: oy + vx };
      if (rot === 180) return { x: ox + W - vx, y: oy + H - vy };
      if (rot === 270) return { x: ox + vy, y: oy + H - vx };
      return { x: ox + vx, y: oy + vy };
    },
  };
}

/**
 * Merge multiple PDF byte buffers into a single PDF
 */
export async function mergePDFs(pdfBuffers: ArrayBuffer[]): Promise<Uint8Array> {
  logger.time('MergePDFs');
  try {
    const mergedPdf = await PDFDocument.create();

    for (const buffer of pdfBuffers) {
      const pdf = await loadPdfForEditing(buffer);
      const copiedPages = await mergedPdf.copyPages(pdf, pdf.getPageIndices());
      copiedPages.forEach((page) => mergedPdf.addPage(page));
    }

    const saved = await mergedPdf.save();
    logger.timeEnd('PdfEngine', 'MergePDFs');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error merging PDFs', err);
    throw err;
  }
}

/**
 * Split / Extract selected pages from a PDF
 * @param pageIndices 0-indexed array of page numbers to include
 */
export async function splitPDF(pdfBuffer: ArrayBuffer, pageIndices: number[]): Promise<Uint8Array> {
  logger.time('SplitPDF');
  try {
    const sourcePdf = await loadPdfForEditing(pdfBuffer);
    const newPdf = await PDFDocument.create();

    const totalPages = sourcePdf.getPageCount();
    const validIndices = pageIndices.filter((idx) => idx >= 0 && idx < totalPages);
    if (validIndices.length === 0) {
      throw new Error('No valid pages selected for export');
    }

    const copiedPages = await newPdf.copyPages(sourcePdf, validIndices);
    copiedPages.forEach((page) => newPdf.addPage(page));

    const saved = await newPdf.save();
    logger.timeEnd('PdfEngine', 'SplitPDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error splitting PDF', err);
    throw err;
  }
}

/**
 * Reorganize, reorder, duplicate, and rotate pages of a PDF document
 * @param pageIndices Array of 0-indexed page numbers in desired output order
 * @param rotations Optional map of target output page index to additional degrees
 */
export async function reorganizePDFPages(
  pdfBuffer: ArrayBuffer,
  pageIndices: number[],
  rotations: Record<number, number> = {}
): Promise<Uint8Array> {
  logger.time('ReorganizePDFPages');
  try {
    const sourcePdf = await loadPdfForEditing(pdfBuffer);
    const newPdf = await PDFDocument.create();
    const totalPages = sourcePdf.getPageCount();

    const validIndices = pageIndices.filter((idx) => idx >= 0 && idx < totalPages);
    if (validIndices.length === 0) {
      throw new Error('No valid page sequence provided');
    }

    const copiedPages = await newPdf.copyPages(sourcePdf, validIndices);
    copiedPages.forEach((page, outIdx) => {
      if (rotations[outIdx]) {
        const currentRot = page.getRotation().angle;
        page.setRotation(degrees((currentRot + rotations[outIdx]) % 360));
      }
      newPdf.addPage(page);
    });

    const saved = await newPdf.save();
    logger.timeEnd('PdfEngine', 'ReorganizePDFPages');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error reorganizing PDF pages', err);
    throw err;
  }
}

/**
 * Convert a non-JPEG/PNG data URL to JPEG via offscreen canvas.
 * pdf-lib only supports JPEG and PNG embedding, so WebP, GIF, BMP,
 * HEIC, etc. must be converted before passing to embedJpg/embedPng.
 */
export async function ensureJpegOrPngDataUrl(dataUrl: string): Promise<string> {
  if (dataUrl.startsWith('data:image/png') || dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg')) {
    return dataUrl;
  }
  // Convert unsupported format to JPEG via canvas
  return new Promise<string>((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        canvas.width = 0;
        canvas.height = 0;
        reject(new Error('Canvas context unavailable'));
        return;
      }
      // Fill white background for transparency safety
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0);
      const jpegUrl = canvas.toDataURL('image/jpeg', 0.92);
      canvas.width = 0;
      canvas.height = 0;
      resolve(jpegUrl);
    };
    img.onerror = () => reject(new Error('Failed to load image for format conversion'));
    img.src = dataUrl;
  });
}

/** Compute page size and centered draw rect for an image (shared by imagesToPDF & imagesToSearchablePdf) */
export function computeImagePageLayout(
  imgWidth: number,
  imgHeight: number,
  options: ImageToPdfOptions
): { pageWidth: number; pageHeight: number; x: number; y: number; drawWidth: number; drawHeight: number; margin: number; availableWidth: number; availableHeight: number } {
  let pageWidth = PageSizes.A4[0];
  let pageHeight = PageSizes.A4[1];

  if (options.pageSize === 'a3') {
    pageWidth = PageSizes.A3[0];
    pageHeight = PageSizes.A3[1];
  } else if (options.pageSize === 'a5') {
    pageWidth = PageSizes.A5[0];
    pageHeight = PageSizes.A5[1];
  } else if (options.pageSize === 'letter') {
    pageWidth = PageSizes.Letter[0];
    pageHeight = PageSizes.Letter[1];
  } else if (options.pageSize === 'legal') {
    pageWidth = PageSizes.Legal[0];
    pageHeight = PageSizes.Legal[1];
  } else if (options.pageSize === 'fit') {
    // Normalize points to standard 150 DPI to prevent 50-inch wide pages
    const pointScale = imgWidth > 1200 || imgHeight > 1200 ? 72 / 150 : 1.0;
    pageWidth = Math.round(imgWidth * pointScale + options.margin * 2);
    pageHeight = Math.round(imgHeight * pointScale + options.margin * 2);
  }

  const isLandscapeImage = imgWidth > imgHeight;
  if (options.pageSize !== 'fit') {
    if (options.orientation === 'auto') {
      if (isLandscapeImage && pageWidth < pageHeight) {
        const temp = pageWidth;
        pageWidth = pageHeight;
        pageHeight = temp;
      }
    } else if (options.orientation === 'landscape' && pageWidth < pageHeight) {
      const temp = pageWidth;
      pageWidth = pageHeight;
      pageHeight = temp;
    } else if (options.orientation === 'portrait' && pageWidth > pageHeight) {
      const temp = pageWidth;
      pageWidth = pageHeight;
      pageHeight = temp;
    }
  }

  const margin = options.margin;
  const availableWidth = Math.max(10, pageWidth - margin * 2);
  const availableHeight = Math.max(10, pageHeight - margin * 2);
  const scale = Math.min(availableWidth / imgWidth, availableHeight / imgHeight);
  const drawWidth = imgWidth * scale;
  const drawHeight = imgHeight * scale;
  const x = margin + (availableWidth - drawWidth) / 2;
  const y = margin + (availableHeight - drawHeight) / 2;

  return { pageWidth, pageHeight, x, y, drawWidth, drawHeight, margin, availableWidth, availableHeight };
}

/**
 * Convert an array of image data URLs to a multi-page PDF
 */
export async function imagesToPDF(
  images: { dataUrl: string; width?: number; height?: number }[],
  options: ImageToPdfOptions = { pageSize: 'a4', orientation: 'portrait', margin: 20 }
): Promise<Uint8Array> {
  logger.time('ImagesToPDF');
  try {
    const pdfDoc = await PDFDocument.create();

    for (const imgItem of images) {
      // Ensure we have a format pdf-lib can handle
      const safeDataUrl = await ensureJpegOrPngDataUrl(imgItem.dataUrl);

      let embeddedImage;
      if (safeDataUrl.startsWith('data:image/png')) {
        embeddedImage = await pdfDoc.embedPng(safeDataUrl);
      } else {
        embeddedImage = await pdfDoc.embedJpg(safeDataUrl);
      }

      const imgWidth = embeddedImage.width;
      const imgHeight = embeddedImage.height;
      const layout = computeImagePageLayout(imgWidth, imgHeight, options);

      const page = pdfDoc.addPage([layout.pageWidth, layout.pageHeight]);
      if (options.backgroundColor && options.backgroundColor !== 'white') {
        const bg =
          options.backgroundColor === 'black'
            ? rgb(0.05, 0.05, 0.06)
            : rgb(0.985, 0.968, 0.93); // cream
        page.drawRectangle({ x: 0, y: 0, width: layout.pageWidth, height: layout.pageHeight, color: bg });
      }

      const useCover = options.fitMode === 'cover' && options.pageSize !== 'fit';
      if (useCover) {
        const coverCanvas = document.createElement('canvas');
        const targetRatio = layout.availableWidth / layout.availableHeight;
        const imgRatio = imgWidth / imgHeight;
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
        const croppedUrl = coverCanvas.toDataURL('image/jpeg', options.quality ?? 0.92);
        coverCanvas.width = 0;
        coverCanvas.height = 0;
        const croppedEmbed = await pdfDoc.embedJpg(croppedUrl);
        page.drawImage(croppedEmbed, {
          x: layout.margin,
          y: layout.margin,
          width: layout.availableWidth,
          height: layout.availableHeight,
        });
      } else {
        page.drawImage(embeddedImage, {
          x: layout.x,
          y: layout.y,
          width: layout.drawWidth,
          height: layout.drawHeight,
        });
      }
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfEngine', 'ImagesToPDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error converting images to PDF', err);
    throw err;
  }
}

/**
 * Rotate specific pages or all pages of a PDF
 */
export async function rotatePDFPages(
  pdfBuffer: ArrayBuffer,
  rotationMap: Record<number, number>
): Promise<Uint8Array> {
  logger.time('RotatePDF');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const pages = pdfDoc.getPages();

    for (const [indexStr, angle] of Object.entries(rotationMap)) {
      const idx = parseInt(indexStr, 10);
      if (idx >= 0 && idx < pages.length) {
        const currentRotation = pages[idx].getRotation().angle;
        pages[idx].setRotation(degrees((currentRotation + angle) % 360));
      }
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfEngine', 'RotatePDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error rotating PDF pages', err);
    throw err;
  }
}

/**
 * Add watermark text to all pages of a PDF
 */
export async function addWatermarkToPDF(
  pdfBuffer: ArrayBuffer,
  options: WatermarkOptions
): Promise<Uint8Array> {
  logger.time('WatermarkPDF');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
    const pages = pdfDoc.getPages();

    const fontSize = options.fontSize || 42;
    const opacity = options.opacity !== undefined ? options.opacity : 0.25;
    const color = options.color
      ? rgb(options.color.r, options.color.g, options.color.b)
      : rgb(0.5, 0.5, 0.5);
    const angleDeg = options.angle !== undefined ? options.angle : -45;
    const angleRad = (angleDeg * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const textWidth = font.widthOfTextAtSize(options.text, fontSize);
    const textHeight = font.heightAtSize(fontSize);

    for (const page of pages) {
      const view = visualFrame(page);
      if (options.tiled) {
        const stepX = Math.max(120, textWidth + 70);
        const stepY = Math.max(95, fontSize * 3.1);
        for (let row = 0, vy = 24; vy < view.height + stepY; row++, vy += stepY) {
          const xOffset = (row % 2) * (stepX / 2) - stepX / 2;
          for (let vx = xOffset; vx < view.width + stepX; vx += stepX) {
            const { x, y } = view.toPdf(vx, vy);
            page.drawText(options.text, {
              x,
              y,
              size: fontSize,
              font,
              color,
              opacity,
              rotate: degrees(angleDeg + view.rotate.angle),
            });
          }
        }
      } else {
        // Start point that centers the rotated text on the visible page
        const { x, y } = view.toPdf(
          view.width / 2 - (textWidth * cosA - textHeight * sinA) / 2,
          view.height / 2 - (textWidth * sinA + textHeight * cosA) / 2
        );

        page.drawText(options.text, {
          x,
          y,
          size: fontSize,
          font,
          color,
          opacity,
          rotate: degrees(angleDeg + view.rotate.angle),
        });
      }
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfEngine', 'WatermarkPDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error adding watermark to PDF', err);
    throw err;
  }
}

/**
 * Add clean page numbers to PDF pages (Header or Footer)
 */
export async function addPageNumbersToPDF(
  pdfBuffer: ArrayBuffer,
  options: PageNumberOptions
): Promise<Uint8Array> {
  logger.time('AddPageNumbers');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const pages = pdfDoc.getPages();
    const totalPages = pages.length;

    const fontSize = options.fontSize || 10;
    const opacity = options.opacity !== undefined ? options.opacity : 0.85;
    const color = options.color
      ? rgb(options.color.r, options.color.g, options.color.b)
      : rgb(0.2, 0.2, 0.2);
    const startPage = options.startPage || 1;

    for (let i = 0; i < totalPages; i++) {
      const pageNum = i + startPage;
      const page = pages[i];
      const view = visualFrame(page);
      const { width, height } = view;

      let text = `${pageNum}`;
      if (options.format === 'page_of_total') {
        text = options.prefix ? `${options.prefix} ${pageNum} of ${totalPages}` : `Page ${pageNum} of ${totalPages}`;
      } else if (options.format === 'simple_slash') {
        text = `${pageNum} / ${totalPages}`;
      } else if (options.prefix) {
        text = `${options.prefix} ${pageNum}`;
      }

      const textWidth = font.widthOfTextAtSize(text, fontSize);
      const margin = 28;

      let x = (width - textWidth) / 2;
      let y = margin;

      if (options.position === 'bottom_left') {
        x = margin;
        y = margin;
      } else if (options.position === 'bottom_right') {
        x = width - textWidth - margin;
        y = margin;
      } else if (options.position === 'top_center') {
        x = (width - textWidth) / 2;
        y = height - margin - fontSize;
      } else if (options.position === 'top_right') {
        x = width - textWidth - margin;
        y = height - margin - fontSize;
      }

      page.drawText(text, {
        ...view.toPdf(x, y),
        size: fontSize,
        font,
        color,
        opacity,
        rotate: view.rotate,
      });
    }

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfEngine', 'AddPageNumbers');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error adding page numbers', err);
    throw err;
  }
}

/**
 * Read metadata from a PDF document
 */
export async function getPDFMetadata(pdfBuffer: ArrayBuffer): Promise<PdfMetadataOptions> {
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    return {
      title: pdfDoc.getTitle() || '',
      author: pdfDoc.getAuthor() || '',
      subject: pdfDoc.getSubject() || '',
      keywords: (pdfDoc.getKeywords() || '').split(/[;,]/).map((k) => k.trim()).filter(Boolean),
      creator: pdfDoc.getCreator() || '',
    };
  } catch (err) {
    logger.error('PdfEngine', 'Error reading PDF metadata', err);
    return {};
  }
}

/**
 * Update metadata in a PDF document
 */
export async function updatePDFMetadata(
  pdfBuffer: ArrayBuffer,
  metadata: PdfMetadataOptions
): Promise<Uint8Array> {
  logger.time('UpdateMetadata');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    if (metadata.title !== undefined) pdfDoc.setTitle(metadata.title);
    if (metadata.author !== undefined) pdfDoc.setAuthor(metadata.author);
    if (metadata.subject !== undefined) pdfDoc.setSubject(metadata.subject);
    // pdf-lib joins keywords with spaces, which merges multi-word keywords; keep them comma separated
    if (metadata.keywords !== undefined) pdfDoc.setKeywords([metadata.keywords.join(', ')]);
    if (metadata.creator !== undefined) pdfDoc.setCreator(metadata.creator);

    pdfDoc.setModificationDate(new Date());

    const saved = await pdfDoc.save();
    logger.timeEnd('PdfEngine', 'UpdateMetadata');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error updating PDF metadata', err);
    throw err;
  }
}

/**
 * Compress an entire PDF document by downsampling/re-encoding pages to target resolution and quality
 */
export async function compressPDFDocument(
  pdfBuffer: ArrayBuffer | Uint8Array,
  options: PdfCompressionOptions = { quality: 0.75, scale: 1.0 },
  onProgress?: (current: number, total: number) => void
): Promise<Uint8Array> {
  logger.time('CompressPDF');
  try {
    const scale = options.scale || 1.0;
    const quality = options.quality !== undefined ? options.quality : 0.75;
    const grayscale = !!options.grayscale;
    const pages = await renderAllPdfPages(pdfBuffer, scale, onProgress, 'jpeg', quality, grayscale);

    if (pages.length === 0) {
      throw new Error('No pages rendered for compression');
    }

    const compressedPdf = await PDFDocument.create();

    for (let i = 0; i < pages.length; i++) {
      const page = pages[i];
      const jpgImage = await compressedPdf.embedJpg(page.dataUrl);

      // The render is already upright, so the page takes its visible size (rotation applied) in points
      const width = page.width / scale;
      const height = page.height / scale;
      const pdfPage = compressedPdf.addPage([width, height]);
      pdfPage.drawImage(jpgImage, { x: 0, y: 0, width, height });
    }

    const saved = await compressedPdf.save({ useObjectStreams: true });
    logger.timeEnd('PdfEngine', 'CompressPDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error compressing PDF', err);
    throw err;
  }
}

/**
 * Lossless PDF optimization: rewrites using compressed object streams without rasterizing text or vectors.
 */
export async function optimizePDFLossless(pdfBuffer: ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  logger.time('OptimizePDFLossless');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const saved = await pdfDoc.save({ useObjectStreams: true });
    logger.timeEnd('PdfEngine', 'OptimizePDFLossless');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error optimizing PDF losslessly', err);
    throw err;
  }
}

/**
 * Compress a PDF to stay at or under a target KB budget by adapting quality and render scale.
 * Useful for upload portals with strict file limits (e.g., 200 KB, 500 KB, 1 MB).
 */
export async function compressPdfToTargetKB(
  pdfBuffer: ArrayBuffer | Uint8Array,
  targetKB: number,
  options: { grayscale?: boolean } = {},
  onProgress?: (current: number, total: number, status?: string) => void
): Promise<Uint8Array> {
  const targetBytes = Math.max(10, targetKB) * 1024;
  const attempts: { scale: number; quality: number }[] = [
    { scale: 1.25, quality: 0.82 },
    { scale: 1.0, quality: 0.72 },
    { scale: 0.85, quality: 0.62 },
    { scale: 0.75, quality: 0.52 },
    { scale: 0.6, quality: 0.45 },
    { scale: 0.5, quality: 0.35 },
    { scale: 0.4, quality: 0.28 },
  ];

  let smallest: Uint8Array | null = null;
  for (let i = 0; i < attempts.length; i++) {
    const { scale, quality } = attempts[i];
    const bytes = await compressPDFDocument(
      pdfBuffer,
      { scale, quality, grayscale: options.grayscale },
      (cur, tot) => onProgress?.(cur, tot, `Pass ${i + 1}: ${Math.round(quality * 100)}% quality @ ${Math.round(scale * 72)} dpi`)
    );
    if (!smallest || bytes.byteLength < smallest.byteLength) smallest = bytes;
    if (bytes.byteLength <= targetBytes) return bytes;
  }
  return smallest!;
}

/**
 * Remove specific pages from a PDF
 */
export async function removePagesFromPDF(
  pdfBuffer: ArrayBuffer,
  indicesToRemove: number[]
): Promise<Uint8Array> {
  logger.time('RemovePagesPDF');
  try {
    const pdfDoc = await loadPdfForEditing(pdfBuffer);
    const total = pdfDoc.getPageCount();
    const keepIndices: number[] = [];

    for (let i = 0; i < total; i++) {
      if (!indicesToRemove.includes(i)) {
        keepIndices.push(i);
      }
    }

    if (keepIndices.length === 0) {
      throw new Error('Cannot remove all pages from PDF');
    }

    const newDoc = await PDFDocument.create();
    const copied = await newDoc.copyPages(pdfDoc, keepIndices);
    copied.forEach((p) => newDoc.addPage(p));

    const saved = await newDoc.save();
    logger.timeEnd('PdfEngine', 'RemovePagesPDF');
    return saved;
  } catch (err) {
    logger.error('PdfEngine', 'Error removing pages from PDF', err);
    throw err;
  }
}

