import type { ScannerFilter, ImageEnhanceOptions } from '../core/types';
import { APP_CONFIG } from '../core/constants';
import { logger } from '../core/logger';
import { disposeCanvas } from '../utils/geometry';

export type { ScannerFilter, ImageEnhanceOptions };

/**
 * Separable box blur on a Float32 grid (2 passes yields a smooth, halo-free surface)
 */
function boxBlurGrid(grid: Float32Array, w: number, h: number, radius: number): void {
  const tmp = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let sum = 0;
      for (let k = x0; k <= x1; k++) sum += grid[row + k];
      tmp[row + x] = sum / (x1 - x0 + 1);
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = y0; k <= y1; k++) sum += tmp[k * w + x];
      grid[y * w + x] = sum / (y1 - y0 + 1);
    }
  }
}

/**
 * Separable morphological max filter on a Float32 grid
 */
function dilateGrid(grid: Float32Array, w: number, h: number, radius: number): Float32Array {
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(w - 1, x + radius);
      let m = 0;
      for (let k = x0; k <= x1; k++) if (grid[row + k] > m) m = grid[row + k];
      tmp[row + x] = m;
    }
  }
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(h - 1, y + radius);
    for (let x = 0; x < w; x++) {
      let m = 0;
      for (let k = y0; k <= y1; k++) if (tmp[k * w + x] > m) m = tmp[k * w + x];
      out[y * w + x] = m;
    }
  }
  return out;
}

/**
 * Halo-free Local Illumination Normalization & Shadow Removal.
 * Estimates the smooth paper-brightness envelope from low-saturation pixels on a coarse grid
 * (ignoring colored banners, photos, stamps, and ink strokes), so solid colored headers and
 * photos stay rich and intact instead of being blown out to white.
 */
function normalizeIlluminationAndShadows(
  data: Uint8ClampedArray,
  width: number,
  height: number
) {
  const maxGrid = 96;
  const scale = Math.min(1, maxGrid / Math.max(width, height));
  const gw = Math.max(8, Math.round(width * scale));
  const gh = Math.max(8, Math.round(height * scale));
  const gTotal = gw * gh;

  const cellPaper = new Float32Array(gTotal);
  const hasPaper = new Uint8Array(gTotal);

  for (let y = 0; y < height; y++) {
    const gy = Math.min(gh - 1, Math.floor((y * gh) / height));
    const yOff = y * width;
    const gRow = gy * gw;
    for (let x = 0; x < width; x++) {
      const idx = (yOff + x) * 4;
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = (r * 77 + g * 150 + b * 29) >> 8;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      const gi = gRow + Math.min(gw - 1, Math.floor((x * gw) / width));
      if (chroma < 24 && lum > 70 && lum > cellPaper[gi]) {
        cellPaper[gi] = lum;
        hasPaper[gi] = 1;
      }
    }
  }

  let paperCells = 0;
  for (let i = 0; i < gTotal; i++) if (hasPaper[i]) paperCells++;

  // If the image has almost no neutral paper (e.g. a full-bleed color photo), skip normalization
  if (paperCells < gTotal * 0.15) return;

  // Build coarse background grid from neutral (paper) cells, leaving colored headers/photos empty
  let bg: Float32Array = new Float32Array(gTotal);
  for (let i = 0; i < gTotal; i++) {
    bg[i] = hasPaper[i] ? cellPaper[i] : 0;
  }

  // Fill colored/dark regions (headers, photos, seals) from neighbouring paper brightness
  const known = new Uint8Array(hasPaper);
  const nextBg = new Float32Array(gTotal);
  const nextKnown = new Uint8Array(gTotal);
  for (let iter = 0; iter < Math.max(gw, gh); iter++) {
    let filledAny = false;
    nextBg.set(bg);
    nextKnown.set(known);
    for (let y = 0; y < gh; y++) {
      for (let x = 0; x < gw; x++) {
        const i = y * gw + x;
        if (known[i]) continue;
        let sum = 0;
        let cnt = 0;
        if (x > 0 && known[i - 1]) { sum += bg[i - 1]; cnt++; }
        if (x < gw - 1 && known[i + 1]) { sum += bg[i + 1]; cnt++; }
        if (y > 0 && known[i - gw]) { sum += bg[i - gw]; cnt++; }
        if (y < gh - 1 && known[i + gw]) { sum += bg[i + gw]; cnt++; }
        if (cnt > 0) {
          nextBg[i] = sum / cnt;
          nextKnown[i] = 1;
          filledAny = true;
        }
      }
    }
    bg.set(nextBg);
    known.set(nextKnown);
    if (!filledAny) break;
  }

  // Small morphological max bridges over text strokes & thin borders without lagging shadow gradients
  const dilateRadius = Math.max(2, Math.min(5, Math.round(Math.min(gw, gh) * 0.045)));
  bg = dilateGrid(bg, gw, gh, dilateRadius);

  // Check if the estimated paper brightness is high enough to treat as a paper document
  const sorted = Array.from(bg).filter((v) => v > 0).sort((a, b) => a - b);
  if (sorted.length === 0) return;
  const p90 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
  if (p90 < 100) return;

  // Smooth the illumination surface to prevent any halos
  boxBlurGrid(bg, gw, gh, 3);
  boxBlurGrid(bg, gw, gh, 3);

  const targetWhite = 250;
  const maxGain = 2.8;
  const minBg = 65;

  // Bilinearly sample smooth scalar gain (preserves natural RGB hues)
  for (let y = 0; y < height; y++) {
    const gyF = ((y + 0.5) * gh) / height - 0.5;
    const gy0 = Math.max(0, Math.min(gh - 1, Math.floor(gyF)));
    const gy1 = Math.min(gh - 1, gy0 + 1);
    const ty = Math.max(0, Math.min(1, gyF - gy0));
    const yOff = y * width;
    const row0 = gy0 * gw;
    const row1 = gy1 * gw;

    for (let x = 0; x < width; x++) {
      const gxF = ((x + 0.5) * gw) / width - 0.5;
      const gx0 = Math.max(0, Math.min(gw - 1, Math.floor(gxF)));
      const gx1 = Math.min(gw - 1, gx0 + 1);
      const tx = Math.max(0, Math.min(1, gxF - gx0));

      const top = bg[row0 + gx0] * (1 - tx) + bg[row0 + gx1] * tx;
      const bot = bg[row1 + gx0] * (1 - tx) + bg[row1 + gx1] * tx;
      const localBg = Math.max(minBg, top * (1 - ty) + bot * ty);

      // Gentle gain cap avoids blowing out dark frames or low-light photos
      const gain = Math.min(maxGain, Math.max(1.0, targetWhite / localBg));
      const idx = (yOff + x) * 4;
      data[idx] = Math.min(255, (data[idx] * gain) | 0);
      data[idx + 1] = Math.min(255, (data[idx + 1] * gain) | 0);
      data[idx + 2] = Math.min(255, (data[idx + 2] * gain) | 0);
    }
  }
}

/**
 * High-Accuracy Sauvola Adaptive Binarization for Magic B&W Mode.
 * Keeps text razor-sharp on pure white paper while preserving solid dark elements
 * (colored headers, seals, stamps, dark clothes in photos) instead of hollowing them out.
 */
function applySauvolaMagicBW(
  data: Uint8ClampedArray,
  width: number,
  height: number,
  sensitivity: number = 0.22
) {
  const wPlus1 = width + 1;
  const total = wPlus1 * (height + 1);
  const integral = new Float64Array(total);
  const integralSq = new Float64Array(total);

  for (let y = 0; y < height; y++) {
    let rowSum = 0;
    let rowSumSq = 0;
    const yOffset = y * width;
    const intY = (y + 1) * wPlus1;
    const prevIntY = y * wPlus1;

    for (let x = 0; x < width; x++) {
      const idx = (yOffset + x) * 4;
      const g = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
      rowSum += g;
      rowSumSq += g * g;

      integral[intY + (x + 1)] = integral[prevIntY + (x + 1)] + rowSum;
      integralSq[intY + (x + 1)] = integralSq[prevIntY + (x + 1)] + rowSumSq;
    }
  }

  const radius = Math.max(12, Math.min(50, Math.round(width * 0.035)));
  const k = Math.max(0.05, Math.min(0.5, sensitivity));
  const R = 128;

  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    const y1Off = y1 * wPlus1;
    const y0Off = y0 * wPlus1;
    const yOffset = y * width;

    for (let x = 0; x < width; x++) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const count = (x1 - x0) * (y1 - y0);

      const sum = integral[y1Off + x1] - integral[y0Off + x1] - integral[y1Off + x0] + integral[y0Off + x0];
      const sumSq = integralSq[y1Off + x1] - integralSq[y0Off + x1] - integralSq[y1Off + x0] + integralSq[y0Off + x0];

      const mean = sum / count;
      const variance = Math.max(0, sumSq / count - mean * mean);
      const stdDev = Math.sqrt(variance);

      // Sauvola formula: T = mean * (1 + k * (stdDev / R - 1))
      const rawThreshold = Math.max(30, Math.min(235, mean * (1 + k * (stdDev / R - 1))));
      // In genuinely dark solid areas (headers, seals, dark shirts), keep dark ink dark
      // instead of collapsing threshold below local brightness and turning shapes hollow white.
      const threshold = mean < 175 ? Math.max(rawThreshold, 145) : rawThreshold;

      const idx = (yOffset + x) * 4;
      const currentGray = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;

      let val = 255;
      if (currentGray < threshold) {
        const diff = threshold - currentGray;
        if (diff > 18) {
          val = 0;
        } else {
          val = Math.max(0, Math.min(45, Math.round((18 - diff) * 2.5)));
        }
      }

      data[idx] = val;
      data[idx + 1] = val;
      data[idx + 2] = val;
    }
  }
}

/**
 * Edge cleaning for Magic B&W: neutral, low-saturation solid dark regions connected to the
 * page border are table/background captured outside the paper. Colored headers/banners,
 * seals, photos, and thin strokes are preserved, and removal is capped so a page can never
 * be wiped blank.
 */
function cleanDarkBorders(
  data: Uint8ClampedArray,
  origNeutralDark: Uint8Array,
  width: number,
  height: number
) {
  const total = width * height;
  const dark = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    dark[i] = data[i * 4] < 128 && origNeutralDark[i] ? 1 : 0;
  }

  // Integral image of the dark mask for O(1) box sums
  const w1 = width + 1;
  const integral = new Int32Array(w1 * (height + 1));
  for (let y = 0; y < height; y++) {
    let row = 0;
    for (let x = 0; x < width; x++) {
      row += dark[y * width + x];
      integral[(y + 1) * w1 + x + 1] = integral[y * w1 + x + 1] + row;
    }
  }

  // "Solid" = dark pixel whose 7x7 neighbourhood is at least 85% neutral dark (strokes are thinner)
  const r = 3;
  const solid = new Uint8Array(total);
  for (let y = 0; y < height; y++) {
    const y0 = Math.max(0, y - r);
    const y1 = Math.min(height, y + r + 1);
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!dark[i]) continue;
      const x0 = Math.max(0, x - r);
      const x1 = Math.min(width, x + r + 1);
      const sum = integral[y1 * w1 + x1] - integral[y0 * w1 + x1] - integral[y1 * w1 + x0] + integral[y0 * w1 + x0];
      if (sum >= (x1 - x0) * (y1 - y0) * 0.85) solid[i] = 1;
    }
  }

  const minBlob = Math.max(400, Math.round(total * 0.002));
  const maxRemovable = Math.round(total * 0.4);
  const removed = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let totalRemoved = 0;

  const fillFrom = (start: number) => {
    if (visited[start] || !solid[start]) return;
    let head = 0;
    let tail = 0;
    queue[tail++] = start;
    visited[start] = 1;
    while (head < tail) {
      const i = queue[head++];
      const x = i % width;
      if (x > 0 && solid[i - 1] && !visited[i - 1]) { visited[i - 1] = 1; queue[tail++] = i - 1; }
      if (x < width - 1 && solid[i + 1] && !visited[i + 1]) { visited[i + 1] = 1; queue[tail++] = i + 1; }
      if (i >= width && solid[i - width] && !visited[i - width]) { visited[i - width] = 1; queue[tail++] = i - width; }
      if (i + width < total && solid[i + width] && !visited[i + width]) { visited[i + width] = 1; queue[tail++] = i + width; }
    }
    if (tail < minBlob || totalRemoved + tail > maxRemovable) return;
    totalRemoved += tail;
    for (let k = 0; k < tail; k++) removed[queue[k]] = 1;
  };

  for (let x = 0; x < width; x++) {
    fillFrom(x);
    fillFrom((height - 1) * width + x);
  }
  for (let y = 0; y < height; y++) {
    fillFrom(y * width);
    fillFrom(y * width + width - 1);
  }

  if (totalRemoved === 0) return;

  // Grow the removed area a few pixels over neutral dark fringe pixels (ragged blob edges)
  let frontier: number[] = [];
  for (let i = 0; i < total; i++) if (removed[i]) frontier.push(i);
  for (let step = 0; step < r + 1 && frontier.length; step++) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width;
      const n = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width];
      for (const j of n) {
        if (j >= 0 && j < total && dark[j] && !removed[j]) {
          removed[j] = 1;
          next.push(j);
        }
      }
    }
    frontier = next;
  }

  for (let i = 0; i < total; i++) {
    if (!removed[i]) continue;
    const o = i * 4;
    data[o] = 255;
    data[o + 1] = 255;
    data[o + 2] = 255;
  }
}

/**
 * Sparse luminance stats: median and bright-pixel fraction (> 180)
 */
function luminanceStats(data: Uint8ClampedArray): { median: number; brightFraction: number } {
  const hist = new Uint32Array(256);
  const step = 4 * 7; // every 7th pixel is plenty for a histogram
  let n = 0;
  let bright = 0;
  for (let i = 0; i < data.length; i += step) {
    const lum = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
    hist[lum]++;
    if (lum > 180) bright++;
    n++;
  }
  let acc = 0;
  let median = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= n / 2) {
      median = v;
      break;
    }
  }
  return { median, brightFraction: n > 0 ? bright / n : 1 };
}

/**
 * Fast Look-Up Table (LUT) for brightness & contrast adjustment
 */
function buildBrightnessContrastLut(brightness: number, contrast: number): Uint8Array {
  const lut = new Uint8Array(256);
  const b = brightness * 1.5;
  const factor = (259 * (contrast + 255)) / (255 * (259 - contrast));
  for (let i = 0; i < 256; i++) {
    lut[i] = Math.min(255, Math.max(0, Math.round(factor * (i + b - 128) + 128)));
  }
  return lut;
}

/**
 * Genuine 3x3 Laplacian Unsharp Masking for crisp document text & line enhancement
 */
function applyUnsharpMask(data: Uint8ClampedArray, width: number, height: number, amount: number = 0.55) {
  const copy = new Uint8ClampedArray(data);
  const w4 = width * 4;

  for (let y = 1; y < height - 1; y++) {
    const row = y * w4;
    const prevRow = (y - 1) * w4;
    const nextRow = (y + 1) * w4;

    for (let x = 1; x < width - 1; x++) {
      const idx = row + x * 4;
      for (let c = 0; c < 3; c++) {
        const center = copy[idx + c];
        const blur = (
          copy[prevRow + x * 4 + c] +
          copy[nextRow + x * 4 + c] +
          copy[row + (x - 1) * 4 + c] +
          copy[row + (x + 1) * 4 + c]
        ) >> 2;

        const sharp = center + (center - blur) * amount;
        data[idx + c] = Math.min(255, Math.max(0, sharp | 0));
      }
    }
  }
}

/**
 * Apply filters, shadow removal, and brightness/contrast adjustments with memory & bounds protection
 */
export async function applyImageFilter(
  imageSource: HTMLImageElement | HTMLCanvasElement | HTMLVideoElement,
  options: ScannerFilter | ImageEnhanceOptions,
  legacyQuality: number = APP_CONFIG.defaultJpegQuality
): Promise<string> {
  const opts: ImageEnhanceOptions = typeof options === 'string'
    ? { filter: options, autoLight: true, brightness: 0, contrast: 0, quality: legacyQuality }
    : { autoLight: true, brightness: 0, contrast: 0, quality: legacyQuality, ...options };

  logger.time('ApplyImageFilter');

  let rawWidth = 0;
  let rawHeight = 0;

  if (imageSource instanceof HTMLVideoElement) {
    rawWidth = imageSource.videoWidth;
    rawHeight = imageSource.videoHeight;
  } else if (imageSource instanceof HTMLImageElement) {
    rawWidth = imageSource.naturalWidth || imageSource.width;
    rawHeight = imageSource.naturalHeight || imageSource.height;
  } else {
    rawWidth = imageSource.width;
    rawHeight = imageSource.height;
  }

  if (rawWidth <= 0 || rawHeight <= 0) {
    throw new Error('Cannot apply filter to an empty image');
  }

  // Bound processing dimensions to prevent mobile memory freeze
  const maxDim = opts.maxDimension || APP_CONFIG.maxProcessingDimension;
  let targetWidth = rawWidth;
  let targetHeight = rawHeight;

  if (rawWidth > maxDim || rawHeight > maxDim) {
    const scale = Math.min(maxDim / rawWidth, maxDim / rawHeight);
    targetWidth = Math.max(1, Math.round(rawWidth * scale));
    targetHeight = Math.max(1, Math.round(rawHeight * scale));
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  if (!ctx) {
    throw new Error('Canvas 2D context not available');
  }

  // Fill solid white background first to safeguard against transparent PNG artifacts
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, targetWidth, targetHeight);

  // Draw scaled image
  ctx.drawImage(imageSource, 0, 0, targetWidth, targetHeight);

  if (opts.filter !== 'original' || (opts.brightness || 0) !== 0 || (opts.contrast || 0) !== 0) {
    const imgData = ctx.getImageData(0, 0, targetWidth, targetHeight);
    const data = imgData.data;

    // 0. Dark-background content (dark-mode screenshots, chalkboards, light text on dark paper).
    // Only invert when there is no substantial bright paper area, so a white page photographed on
    // a large dark desk is never inverted into a black slab.
    const { median, brightFraction } = opts.filter !== 'original'
      ? luminanceStats(data)
      : { median: 255, brightFraction: 1 };
    const isDarkBackground = opts.filter !== 'original' && median < 96 && brightFraction < 0.15;
    if (isDarkBackground && (opts.filter === 'bw_document' || opts.filter === 'grayscale')) {
      for (let i = 0; i < data.length; i += 4) {
        data[i] = 255 - data[i];
        data[i + 1] = 255 - data[i + 1];
        data[i + 2] = 255 - data[i + 2];
      }
    }

    // 1. Halo-free Auto Light & Shadow Normalization
    if (opts.autoLight && opts.filter !== 'original' && !isDarkBackground) {
      normalizeIlluminationAndShadows(data, targetWidth, targetHeight);
    }

    // 2. High-speed LUT-based Brightness & Contrast adjustments
    if ((opts.brightness || 0) !== 0 || (opts.contrast || 0) !== 0) {
      const lut = buildBrightnessContrastLut(opts.brightness || 0, opts.contrast || 0);
      for (let i = 0; i < data.length; i += 4) {
        data[i] = lut[data[i]];
        data[i + 1] = lut[data[i + 1]];
        data[i + 2] = lut[data[i + 2]];
      }
    }

    // 3. Document Filter Presets
    if (opts.filter === 'bw_document') {
      // Track neutral dark pixels before binarization so cleanDarkBorders never erases colored headers
      const total = targetWidth * targetHeight;
      const origNeutralDark = new Uint8Array(total);
      for (let i = 0; i < total; i++) {
        const o = i * 4;
        const r = data[o];
        const g = data[o + 1];
        const b = data[o + 2];
        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        const chroma = Math.max(r, g, b) - Math.min(r, g, b);
        if (lum < 80 && chroma < 26) origNeutralDark[i] = 1;
      }
      applySauvolaMagicBW(data, targetWidth, targetHeight, opts.sauvolaSensitivity);
      cleanDarkBorders(data, origNeutralDark, targetWidth, targetHeight);
    } else if (opts.filter === 'magic_color') {
      // Magic Color: gently whiten near-white paper while keeping gray shading, photos & colored inks intact
      for (let i = 0; i < data.length; i += 4) {
        let r = data[i];
        let g = data[i + 1];
        let b = data[i + 2];

        const lum = (r * 77 + g * 150 + b * 29) >> 8;
        const maxC = Math.max(r, g, b);
        const minC = Math.min(r, g, b);
        const chroma = maxC - minC;

        if (lum > 220 && chroma < 18) {
          // Near-white paper background -> smoothly lift to clean paper white
          const factor = Math.min(1, (lum - 220) / 30);
          r = Math.min(255, r + (255 - r) * factor);
          g = Math.min(255, g + (255 - g) * factor);
          b = Math.min(255, b + (255 - b) * factor);
        } else if (chroma >= 28) {
          // Colored ink / stamps / headers -> modest vibrancy boost without clipping
          const avg = (r + g + b) / 3;
          r = Math.min(255, Math.max(0, avg + (r - avg) * 1.2));
          g = Math.min(255, Math.max(0, avg + (g - avg) * 1.2));
          b = Math.min(255, Math.max(0, avg + (b - avg) * 1.2));
        } else if (lum < 140) {
          // Dark neutral ink -> modestly deepen readability
          r = Math.max(0, r * 0.86);
          g = Math.max(0, g * 0.86);
          b = Math.max(0, b * 0.86);
        }

        data[i] = r | 0;
        data[i + 1] = g | 0;
        data[i + 2] = b | 0;
      }
    } else if (opts.filter === 'grayscale') {
      // Adaptive percentile auto-contrast monochrome (guarded so sparse white pages never turn black)
      const hist = new Int32Array(256);
      const totalPixels = targetWidth * targetHeight;
      for (let i = 0; i < data.length; i += 4) {
        const grayVal = (data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8;
        hist[grayVal]++;
      }

      const pLow = totalPixels * 0.005;
      const pHigh = totalPixels * 0.995;
      let count = 0;
      let minG = 0;
      let maxG = 255;
      let foundMin = false;
      for (let i = 0; i < 256; i++) {
        count += hist[i];
        if (!foundMin && count >= pLow) {
          minG = i;
          foundMin = true;
        }
        if (count >= pHigh) {
          maxG = i;
          break;
        }
      }
      if (maxG - minG < 36) {
        minG = 0;
        maxG = 255;
      }
      const range = Math.max(1, maxG - minG);
      const grayLut = new Uint8Array(256);
      for (let i = 0; i < 256; i++) {
        grayLut[i] = Math.min(255, Math.max(0, Math.round(((i - minG) * 255) / range)));
      }

      for (let i = 0; i < data.length; i += 4) {
        const g = grayLut[(data[i] * 77 + data[i + 1] * 150 + data[i + 2] * 29) >> 8];
        data[i] = g;
        data[i + 1] = g;
        data[i + 2] = g;
      }
    } else if (opts.filter === 'sharp') {
      applyUnsharpMask(data, targetWidth, targetHeight, 0.6);
    }

    ctx.putImageData(imgData, 0, 0);
  }

  const result = canvas.toDataURL('image/jpeg', opts.quality || APP_CONFIG.defaultJpegQuality);

  // Clean up canvas memory safely
  disposeCanvas(canvas);

  logger.timeEnd('Filters', 'ApplyImageFilter');
  return result;
}

/**
 * Load an image file or blob as an HTMLImageElement safely
 */
export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    if (!/^(data|blob):/i.test(src)) {
      img.crossOrigin = 'anonymous';
    }
    img.onload = () => resolve(img);
    img.onerror = (err) => reject(err);
    img.src = src;
  });
}
