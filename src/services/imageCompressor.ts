import { logger } from '../core/logger';
import { loadImageElement } from '../lib/imageFilters';
import { blobToDataUrl } from '../utils/fileUtils';
import { disposeCanvas } from '../utils/geometry';

export interface ResizeCompressOptions {
  targetKB?: number;
  quality?: number; // 0.01 to 1.0
  maxWidth?: number;
  maxHeight?: number;
  exactWidth?: number;
  exactHeight?: number;
  fitMode?: 'contain' | 'cover' | 'stretch';
  scale?: number; // 0.1 to 1.0
  format?: 'image/jpeg' | 'image/png' | 'image/webp';
}

export interface CompressionResult {
  blob: Blob;
  dataUrl: string;
  width: number;
  height: number;
  sizeBytes: number;
  originalSizeBytes: number;
  reductionPercentage: number;
  format: string;
}

/**
 * Target size compressor (e.g. 10KB, 20KB, 50KB, 100KB, 200KB for upload forms): finds the
 * largest size that fits at good JPEG/WebP quality, then raises the quality into whatever
 * budget is left. The result stays at or under the target.
 */
export async function compressImageToTargetKB(
  source: string | File | HTMLImageElement,
  targetKB: number,
  format: 'image/jpeg' | 'image/webp' = 'image/jpeg'
): Promise<CompressionResult> {
  logger.time('TargetSizeCompress');

  let img: HTMLImageElement;
  let originalSizeBytes = 0;

  if (source instanceof File) {
    originalSizeBytes = source.size;
    const url = URL.createObjectURL(source);
    img = await loadImageElement(url);
    URL.revokeObjectURL(url);
  } else if (typeof source === 'string') {
    img = await loadImageElement(source);
    originalSizeBytes = Math.round((source.length * 3) / 4);
  } else {
    img = source;
    originalSizeBytes = img.naturalWidth * img.naturalHeight * 4;
  }

  const targetBytes = targetKB * 1024;
  const natW = img.naturalWidth;
  const natH = img.naturalHeight;
  // ponytail: 4 MP cap (~200 dpi for A4); more pixels mostly cost time on phones at these sizes
  const maxScale = Math.min(1, Math.sqrt(4e6 / (natW * natH)));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  let renderedScale = 0;
  const renderAt = (scale: number) => {
    if (scale === renderedScale) return;
    renderedScale = scale;
    canvas.width = Math.max(16, Math.round(natW * scale));
    canvas.height = Math.max(16, Math.round(natH * scale));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  };

  const getBlob = (q: number): Promise<Blob> =>
    new Promise((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Failed to create Blob'));
        },
        format,
        q
      );
    });

  // 1. The largest size that fits at good quality. JPEG size grows roughly with pixel count, so
  //    rescaling by sqrt(target / size) lands close in two or three tries (starting from a ~1 MP probe).
  const GOOD_QUALITY = 0.8;
  let best: { scale: number; blob: Blob } | null = null;
  let tooBig = Infinity; // smallest scale known to overshoot
  let scale = Math.min(maxScale, Math.sqrt(1e6 / (natW * natH)));
  for (let i = 0; i < 6; i++) {
    renderAt(scale);
    const blob = await getBlob(GOOD_QUALITY);
    if (blob.size <= targetBytes) {
      if (!best || scale > best.scale) best = { scale, blob };
      if (scale >= maxScale || blob.size >= targetBytes * 0.9) break;
    } else {
      tooBig = Math.min(tooBig, scale);
    }
    const next = Math.min(maxScale, tooBig * 0.98, scale * Math.sqrt((targetBytes * 0.95) / blob.size));
    if (best && next <= best.scale * 1.01) break;
    scale = next;
  }

  if (best) {
    // 2. Spend what's left of the budget on quality
    renderAt(best.scale);
    let lo = GOOD_QUALITY;
    let hi = 0.95;
    for (let i = 0; i < 3 && best.blob.size < targetBytes * 0.9; i++) {
      const q = (lo + hi) / 2;
      const blob = await getBlob(q);
      if (blob.size <= targetBytes) {
        best = { scale: best.scale, blob };
        lo = q;
      } else {
        hi = q;
      }
    }
  } else {
    // 3. Tiny targets: lower the quality, then the size, until it fits
    let quality = 0.6;
    for (let i = 0; i < 16; i++) {
      renderAt(scale);
      best = { scale, blob: await getBlob(quality) };
      if (best.blob.size <= targetBytes || canvas.width <= 16 || canvas.height <= 16) break;
      if (quality > 0.35) quality -= 0.1;
      else scale *= 0.85;
    }
  }

  const finalBlob = best!.blob;
  const currentWidth = canvas.width;
  const currentHeight = canvas.height;
  const dataUrl = await blobToDataUrl(finalBlob);

  disposeCanvas(canvas);

  const reductionPercentage =
    originalSizeBytes > 0
      ? Math.max(0, Math.round(((originalSizeBytes - finalBlob.size) / originalSizeBytes) * 100))
      : 0;

  logger.timeEnd('Compressor', 'TargetSizeCompress');

  return {
    blob: finalBlob,
    dataUrl,
    width: currentWidth,
    height: currentHeight,
    sizeBytes: finalBlob.size,
    originalSizeBytes,
    reductionPercentage,
    format,
  };
}

/**
 * Manual Dimension Resize, Aspect Ratio Cropping, and Quality Compressor
 */
export async function resizeAndCompressImage(
  source: string | File | HTMLImageElement,
  options: ResizeCompressOptions
): Promise<CompressionResult> {
  let img: HTMLImageElement;
  let originalSizeBytes = 0;

  if (source instanceof File) {
    originalSizeBytes = source.size;
    const url = URL.createObjectURL(source);
    img = await loadImageElement(url);
    URL.revokeObjectURL(url);
  } else if (typeof source === 'string') {
    img = await loadImageElement(source);
    originalSizeBytes = Math.round((source.length * 3) / 4);
  } else {
    img = source;
    originalSizeBytes = img.naturalWidth * img.naturalHeight * 4;
  }

  let targetW = img.naturalWidth;
  let targetH = img.naturalHeight;

  let drawX = 0;
  let drawY = 0;
  let drawW = targetW;
  let drawH = targetH;

  if (options.exactWidth && options.exactHeight) {
    targetW = options.exactWidth;
    targetH = options.exactHeight;

    const fitMode = options.fitMode || 'cover';
    if (fitMode === 'cover') {
      const scale = Math.max(targetW / img.naturalWidth, targetH / img.naturalHeight);
      drawW = Math.round(img.naturalWidth * scale);
      drawH = Math.round(img.naturalHeight * scale);
      drawX = Math.round((targetW - drawW) / 2);
      drawY = Math.round((targetH - drawH) / 2);
    } else if (fitMode === 'contain') {
      const scale = Math.min(targetW / img.naturalWidth, targetH / img.naturalHeight);
      drawW = Math.round(img.naturalWidth * scale);
      drawH = Math.round(img.naturalHeight * scale);
      drawX = Math.round((targetW - drawW) / 2);
      drawY = Math.round((targetH - drawH) / 2);
    } else {
      drawW = targetW;
      drawH = targetH;
    }
  } else if (options.scale !== undefined && options.scale > 0 && options.scale <= 1) {
    targetW = Math.round(img.naturalWidth * options.scale);
    targetH = Math.round(img.naturalHeight * options.scale);
    drawW = targetW;
    drawH = targetH;
  } else if (options.maxWidth || options.maxHeight) {
    const maxW = options.maxWidth || img.naturalWidth;
    const maxH = options.maxHeight || img.naturalHeight;
    const scale = Math.min(maxW / img.naturalWidth, maxH / img.naturalHeight);
    targetW = Math.round(img.naturalWidth * scale);
    targetH = Math.round(img.naturalHeight * scale);
    drawW = targetW;
    drawH = targetH;
  }

  targetW = Math.max(10, targetW);
  targetH = Math.max(10, targetH);

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context not available');

  // Fill white canvas background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetW, targetH);

  ctx.drawImage(img, drawX, drawY, drawW, drawH);

  const format = options.format || 'image/jpeg';
  const quality = options.quality !== undefined ? options.quality : 0.85;

  const blob: Blob = await new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to create Blob'));
      },
      format,
      quality
    );
  });

  const dataUrl = await blobToDataUrl(blob);

  disposeCanvas(canvas);

  const reductionPercentage =
    originalSizeBytes > 0
      ? Math.max(0, Math.round(((originalSizeBytes - blob.size) / originalSizeBytes) * 100))
      : 0;

  return {
    blob,
    dataUrl,
    width: targetW,
    height: targetH,
    sizeBytes: blob.size,
    originalSizeBytes,
    reductionPercentage,
    format,
  };
}
