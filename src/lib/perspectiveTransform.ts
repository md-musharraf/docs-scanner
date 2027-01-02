import type { Point, CornerQuad } from '../core/types';
import {
  euclideanDistance,
  calculateDefaultCorners,
  isValidQuad,
  solvePerspectiveTransform,
  clampPoint,
  polygonArea,
  estimatePerspectiveDimensions,
  disposeCanvas,
} from '../utils/geometry';
import { APP_CONFIG } from '../core/constants';
import { logger } from '../core/logger';

export type { Point, CornerQuad };
export { calculateDefaultCorners };
export const getDefaultCorners = calculateDefaultCorners;
export const dist = euclideanDistance;

/**
 * Document edge & 4-corner detection. Rough outlines come from radial edge scanning and from
 * the bright paper region; each is snapped onto the paper's straight edges and the one with the
 * clearest paper border wins.
 */
export function autoDetectDocumentCorners(
  canvas: HTMLCanvasElement,
  fallbackMargin: number = 0
): CornerQuad {
  logger.time('AutoDetectCorners');
  const width = canvas.width;
  const height = canvas.height;

  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) {
    return calculateDefaultCorners(width, height, fallbackMargin);
  }

  // Downsample to fast resolution for computer vision processing
  const maxDim = 360;
  const scale = Math.min(maxDim / width, maxDim / height);
  const procW = Math.max(64, Math.round(width * scale));
  const procH = Math.max(64, Math.round(height * scale));

  const procCanvas = document.createElement('canvas');
  procCanvas.width = procW;
  procCanvas.height = procH;
  const pCtx = procCanvas.getContext('2d', { willReadFrequently: true });
  if (!pCtx) {
    return calculateDefaultCorners(width, height, fallbackMargin);
  }

  pCtx.drawImage(canvas, 0, 0, procW, procH);
  const imgData = pCtx.getImageData(0, 0, procW, procH);
  const data = imgData.data;
  const total = procW * procH;

  // 1. Grayscale conversion with perceptual luminance
  const gray = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    // Standard Rec. 601 luma: (R*299 + G*587 + B*114) / 1000
    gray[i] = (data[idx] * 77 + data[idx + 1] * 150 + data[idx + 2] * 29) >> 8;
  }

  // 2. 3x3 Gaussian Blur to remove noise & high-frequency text inside page
  const blurred = new Uint8Array(total);
  for (let y = 1; y < procH - 1; y++) {
    const prevY = (y - 1) * procW;
    const currY = y * procW;
    const nextY = (y + 1) * procW;
    for (let x = 1; x < procW - 1; x++) {
      const val =
        gray[prevY + x - 1] + 2 * gray[prevY + x] + gray[prevY + x + 1] +
        2 * gray[currY + x - 1] + 4 * gray[currY + x] + 2 * gray[currY + x + 1] +
        gray[nextY + x - 1] + 2 * gray[nextY + x] + gray[nextY + x + 1];
      blurred[currY + x] = val >> 4;
    }
  }

  // 3. 3x3 Sobel Gradient Magnitude to emphasize document borders
  const gradient = new Uint8Array(total);
  let maxGrad = 0;
  for (let y = 1; y < procH - 1; y++) {
    const prevY = (y - 1) * procW;
    const currY = y * procW;
    const nextY = (y + 1) * procW;
    for (let x = 1; x < procW - 1; x++) {
      // Horizontal gradient
      const gx =
        -blurred[prevY + x - 1] + blurred[prevY + x + 1] +
        -2 * blurred[currY + x - 1] + 2 * blurred[currY + x + 1] +
        -blurred[nextY + x - 1] + blurred[nextY + x + 1];

      // Vertical gradient
      const gy =
        -blurred[prevY + x - 1] - 2 * blurred[prevY + x] - blurred[prevY + x + 1] +
        blurred[nextY + x - 1] + 2 * blurred[nextY + x] + blurred[nextY + x + 1];

      const mag = Math.min(255, (Math.abs(gx) + Math.abs(gy)) >> 1);
      gradient[currY + x] = mag;
      if (mag > maxGrad) maxGrad = mag;
    }
  }

  // 4. Multi-ray radial boundary scanning from center
  const centerX = procW / 2;
  const centerY = procH / 2;
  const gradThreshold = Math.max(25, Math.round(maxGrad * 0.28));
  const numRays = 48;
  const boundaryPoints: Point[] = [];

  for (let r = 0; r < numRays; r++) {
    const angle = (r * 2 * Math.PI) / numRays;
    const cosA = Math.cos(angle);
    const sinA = Math.sin(angle);
    const maxDist = Math.hypot(procW, procH) / 2;

    let foundEdge: Point | null = null;

    // Scan inward from outer perimeter to latch onto document edge, then outward fallback
    for (let step = maxDist - 4; step >= 15; step -= 1.5) {
      const px = Math.round(centerX + cosA * step);
      const py = Math.round(centerY + sinA * step);

      if (px <= 2 || px >= procW - 3 || py <= 2 || py >= procH - 3) {
        continue;
      }

      const gVal = gradient[py * procW + px];
      if (gVal > gradThreshold) {
        foundEdge = { x: px, y: py };
        break;
      }
    }

    if (!foundEdge) {
      let maxLocalGrad = 0;
      for (let step = 15; step < maxDist; step += 1.5) {
        const px = Math.round(centerX + cosA * step);
        const py = Math.round(centerY + sinA * step);

        if (px <= 2 || px >= procW - 3 || py <= 2 || py >= procH - 3) {
          break;
        }

        const gVal = gradient[py * procW + px];
        if (gVal > gradThreshold && gVal > maxLocalGrad) {
          maxLocalGrad = gVal;
          foundEdge = { x: px, y: py };
        }
      }
    }

    if (foundEdge) {
      boundaryPoints.push(foundEdge);
    }
  }

  // Release processing canvas safely
  disposeCanvas(procCanvas);

  // 5. Candidates: corners of the ray boundary (outermost strong edges) and of the bright paper
  //    region around the centre. Clutter around the page fools the first, shadows the second.
  const candidates: Point[][] = [];
  if (boundaryPoints.length >= 16) {
    const corners = quadrantCorners(boundaryPoints, centerX, centerY);
    if (corners) candidates.push(corners);
  }
  // Paper on a light table: split the bright class again (table vs paper)
  const otsuT = otsu(gray, 0);
  for (const threshold of [Math.max(55, Math.min(210, otsuT - 8)), otsu(gray, otsuT + 1) - 4]) {
    const region = paperRegionCorners(blurred, procW, procH, threshold);
    if (region) candidates.push(region);
  }

  // 6. Snap each onto the paper edges; keep the one whose border best separates paper from background.
  // Require meaningful contrast (>= 8) so a full-bleed card, shadowed page, or internal colored
  // header is never sliced off by a weak/zero-contrast candidate quad.
  let detectedQuad: CornerQuad | null = null;
  let bestContrast = 8;
  for (const rough of candidates) {
    // A badly placed corner skews both of its sides; a second pass straightens them out
    let pts = rough;
    for (let pass = 0; pass < 3; pass++) {
      const next = refineQuad(pts, blurred, procW, procH);
      if (!next || next.some((p, i) => Math.hypot(p.x - rough[i].x, p.y - rough[i].y) > 0.1 * Math.max(procW, procH))) break;
      const moved = Math.max(...next.map((p, i) => Math.hypot(p.x - pts[i].x, p.y - pts[i].y)));
      pts = next;
      if (moved < 0.5) break;
    }
    const [topLeft, topRight, bottomRight, bottomLeft] = pts.map((p) => clampPoint({ x: p.x / scale, y: p.y / scale }, width, height));
    const quad = { topLeft, topRight, bottomRight, bottomLeft };
    if (!isValidQuad(quad, width, height, 0.15) || polygonArea([topLeft, topRight, bottomRight, bottomLeft]) < width * height * 0.05) continue;
    const contrast = borderContrast(pts, blurred, procW, procH);
    if (contrast > bestContrast) {
      bestContrast = contrast;
      detectedQuad = quad;
    }
  }

  logger.timeEnd('Perspective', 'AutoDetectCorners');

  return detectedQuad || calculateDefaultCorners(width, height, fallbackMargin);
}

/** [TL, TR, BR, BL]: the extreme boundary point of each quadrant around the centre */
function quadrantCorners(points: Point[], cx: number, cy: number): Point[] | null {
  let tl: Point | null = null;
  let tr: Point | null = null;
  let br: Point | null = null;
  let bl: Point | null = null;
  let minSum = Infinity;
  let maxDiff = -Infinity;
  let maxSum = -Infinity;
  let minDiff = Infinity;
  for (const pt of points) {
    const sum = pt.x + pt.y;
    const diff = pt.x - pt.y;
    if (pt.x <= cx && pt.y <= cy && sum < minSum) { minSum = sum; tl = pt; }
    if (pt.x >= cx && pt.y <= cy && diff > maxDiff) { maxDiff = diff; tr = pt; }
    if (pt.x >= cx && pt.y >= cy && sum > maxSum) { maxSum = sum; br = pt; }
    if (pt.x <= cx && pt.y >= cy && diff < minDiff) { minDiff = diff; bl = pt; }
  }
  return tl && tr && br && bl ? [tl, tr, br, bl] : null;
}

/** Otsu threshold of the pixels at or above `lo` */
function otsu(gray: Uint8Array, lo: number): number {
  const hist = new Int32Array(256);
  for (let i = 0; i < gray.length; i++) if (gray[i] >= lo) hist[gray[i]]++;
  let total = 0;
  let sumAll = 0;
  for (let t = 0; t < 256; t++) {
    total += hist[t];
    sumAll += t * hist[t];
  }
  let sumBg = 0;
  let weightBg = 0;
  let maxVariance = 0;
  let best = 120;
  for (let t = 0; t < 256; t++) {
    weightBg += hist[t];
    if (weightBg === 0) continue;
    const weightFg = total - weightBg;
    if (weightFg === 0) break;
    sumBg += t * hist[t];
    const meanBg = sumBg / weightBg;
    const meanFg = (sumAll - sumBg) / weightFg;
    const variance = weightBg * weightFg * (meanBg - meanFg) * (meanBg - meanFg);
    if (variance > maxVariance) {
      maxVariance = variance;
      best = t;
    }
  }
  return best;
}

/** [TL, TR, BR, BL] of the bright region (the paper) grown from the brightest pixel near the centre */
function paperRegionCorners(img: Uint8Array, w: number, h: number, threshold: number): Point[] | null {
  let seed = -1;
  let brightest = threshold - 1;
  for (let y = Math.floor(h * 0.4); y < h * 0.6; y++) {
    for (let x = Math.floor(w * 0.4); x < w * 0.6; x++) {
      if (img[y * w + x] > brightest) {
        brightest = img[y * w + x];
        seed = y * w + x;
      }
    }
  }
  if (seed < 0) return null;

  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  let head = 0;
  let tail = 0;
  queue[tail++] = seed;
  seen[seed] = 1;
  let tl = seed;
  let tr = seed;
  let br = seed;
  let bl = seed;
  const sum = (i: number) => (i % w) + Math.floor(i / w);
  const diff = (i: number) => (i % w) - Math.floor(i / w);
  while (head < tail) {
    const i = queue[head++];
    if (sum(i) < sum(tl)) tl = i;
    if (sum(i) > sum(br)) br = i;
    if (diff(i) > diff(tr)) tr = i;
    if (diff(i) < diff(bl)) bl = i;
    const x = i % w;
    for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) {
      if (j >= 0 && j < w * h && !seen[j] && img[j] >= threshold) {
        seen[j] = 1;
        queue[tail++] = j;
      }
    }
  }
  if (tail < w * h * 0.05) return null;
  return [tl, tr, br, bl].map((i) => ({ x: i % w, y: Math.floor(i / w) }));
}

/** Mean brightness step from just outside to just inside a quad's weakest side (paper is brighter) */
function borderContrast(quad: Point[], img: Uint8Array, w: number, h: number): number {
  let weakest = Infinity;
  const inside = (x: number, y: number) => x >= 1 && y >= 1 && x <= w - 2 && y <= h - 2;
  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Unit normal pointing into the quad (corners run clockwise on screen)
    const nx = (-(b.y - a.y) / len) * 3;
    const ny = ((b.x - a.x) / len) * 3;
    let total = 0;
    let n = 0;
    for (let i = 1; i < 20; i++) {
      const px = a.x + ((b.x - a.x) * i) / 20;
      const py = a.y + ((b.y - a.y) * i) / 20;
      const ix = Math.round(px + nx);
      const iy = Math.round(py + ny);
      const ox = Math.round(px - nx);
      const oy = Math.round(py - ny);
      if (!inside(ix, iy) || !inside(ox, oy)) continue;
      total += img[iy * w + ix] - img[oy * w + ox];
      n++;
    }
    // A side along the photo's border has nothing outside it to compare: no evidence
    weakest = Math.min(weakest, n >= 5 ? total / n : 0);
  }
  return weakest;
}

interface Line {
  x: number;
  y: number;
  dx: number;
  dy: number;
}

/** Total-least-squares line through points: centroid + unit direction */
function fitLine(pts: Point[]): Line {
  let mx = 0;
  let my = 0;
  for (const p of pts) {
    mx += p.x;
    my += p.y;
  }
  mx /= pts.length;
  my /= pts.length;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (const p of pts) {
    sxx += (p.x - mx) ** 2;
    syy += (p.y - my) ** 2;
    sxy += (p.x - mx) * (p.y - my);
  }
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { x: mx, y: my, dx: Math.cos(angle), dy: Math.sin(angle) };
}

const lineDistance = (l: Line, p: Point) => Math.abs((p.x - l.x) * l.dy - (p.y - l.y) * l.dx);

function intersectLines(a: Line, b: Line): Point | null {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-3) return null; // (nearly) parallel
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / den;
  return { x: a.x + t * a.dx, y: a.y + t * a.dy };
}

/**
 * Snap a rough quad [TL, TR, BR, BL] onto the paper: at points along each side find the
 * strongest dark-to-bright step going inwards (paper is brighter than what's around it; print
 * near the margin steps the other way), fit a line through them (dropping outliers such as
 * clutter) and intersect neighbouring sides. Corners then sit on the real paper corners
 * instead of the nearest scan ray. Works in processing pixels; null if an edge isn't traceable.
 */
function refineQuad(quad: Point[], img: Uint8Array, w: number, h: number): Point[] | null {
  const at = (x: number, y: number) => img[Math.min(h - 2, Math.max(1, Math.round(y))) * w + Math.min(w - 2, Math.max(1, Math.round(x)))];
  const lines: Line[] = [];
  for (let s = 0; s < 4; s++) {
    const a = quad[s];
    const b = quad[(s + 1) % 4];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 10) return null;
    // Unit normal pointing into the quad (corners run clockwise on screen)
    const nx = -(b.y - a.y) / len;
    const ny = (b.x - a.x) / len;
    const reach = Math.max(5, len * 0.08);
    const pts: Point[] = [];
    for (let i = 0; i <= 24; i++) {
      // Keep clear of the corners, where the neighbouring side would pull the fit
      const t = 0.1 + (0.8 * i) / 24;
      const cx = a.x + (b.x - a.x) * t;
      const cy = a.y + (b.y - a.y) * t;
      let best = 12; // weaker steps are noise
      let found: Point | null = null;
      for (let d = -reach; d <= reach; d += 0.5) {
        const x = cx + nx * d;
        const y = cy + ny * d;
        if (x < 4 || y < 4 || x > w - 5 || y > h - 5) continue;
        const step =
          at(x + nx, y + ny) + at(x + 2 * nx, y + 2 * ny) + at(x + 3 * nx, y + 3 * ny) -
          at(x - nx, y - ny) - at(x - 2 * nx, y - 2 * ny) - at(x - 3 * nx, y - 3 * ny);
        if (step / 3 > best) {
          best = step / 3;
          found = { x, y };
        }
      }
      if (found) pts.push(found);
    }
    if (pts.length < 8) return null;
    const first = fitLine(pts);
    const dists = pts.map((p) => lineDistance(first, p)).sort((p, q) => p - q);
    const cutoff = Math.max(1.5, 2.5 * dists[dists.length >> 1]);
    const inliers = pts.filter((p) => lineDistance(first, p) <= cutoff);
    if (inliers.length < 8) return null;
    lines.push(fitLine(inliers));
  }

  const corners: Point[] = [];
  for (let s = 0; s < 4; s++) {
    const p = intersectLines(lines[(s + 3) % 4], lines[s]);
    if (!p) return null;
    corners.push(p);
  }
  return corners;
}

/**
 * Warp perspective of the quad in sourceCanvas into a rectangular flattened canvas with bounded resolution
 * and high-fidelity bilinear interpolation.
 */
export function warpPerspectiveCrop(
  sourceCanvas: HTMLCanvasElement,
  corners: CornerQuad
): HTMLCanvasElement {
  logger.time('WarpPerspective');
  const { topLeft, topRight, bottomRight, bottomLeft } = corners;

  // Calculate destination dimensions from quad edges using perspective estimation
  const { width: targetWidth, height: targetHeight } = estimatePerspectiveDimensions(
    corners,
    APP_CONFIG.maxProcessingDimension,
    sourceCanvas
  );

  const dstCorners: Point[] = [
    { x: 0, y: 0 },
    { x: targetWidth, y: 0 },
    { x: targetWidth, y: targetHeight },
    { x: 0, y: targetHeight },
  ];

  const srcCorners: Point[] = [topLeft, topRight, bottomRight, bottomLeft];
  const hInv = solvePerspectiveTransform(dstCorners, srcCorners);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = targetWidth;
  outCanvas.height = targetHeight;
  const outCtx = outCanvas.getContext('2d');
  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });

  if (!outCtx || !srcCtx) {
    return sourceCanvas;
  }

  const srcData = srcCtx.getImageData(0, 0, sourceCanvas.width, sourceCanvas.height);
  const srcPixels = srcData.data;
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;

  const outData = outCtx.createImageData(targetWidth, targetHeight);
  const outPixels = outData.data;

  // High quality bilinear interpolation warp with edge clamping and optimized row terms
  for (let y = 0; y < targetHeight; y++) {
    const yTargetOffset = y * targetWidth;
    const h0y = hInv[1] * y + hInv[2];
    const h1y = hInv[4] * y + hInv[5];
    const h2y = hInv[7] * y + hInv[8];

    for (let x = 0; x < targetWidth; x++) {
      const denom = hInv[6] * x + h2y;
      const invDenom = denom !== 0 ? 1 / denom : 1;
      const srcX = (hInv[0] * x + h0y) * invDenom;
      const srcY = (hInv[3] * x + h1y) * invDenom;

      // Clamped bilinear coordinates
      const clampedX = Math.max(0, Math.min(srcW - 1.001, srcX));
      const clampedY = Math.max(0, Math.min(srcH - 1.001, srcY));

      const x0 = clampedX | 0;
      const y0 = clampedY | 0;
      const x1 = Math.min(srcW - 1, x0 + 1);
      const y1 = Math.min(srcH - 1, y0 + 1);

      const dx = clampedX - x0;
      const dy = clampedY - y0;

      const idx00 = (y0 * srcW + x0) * 4;
      const idx10 = (y0 * srcW + x1) * 4;
      const idx01 = (y1 * srcW + x0) * 4;
      const idx11 = (y1 * srcW + x1) * 4;

      const outIdx = (yTargetOffset + x) * 4;
      const oneMinusDx = 1 - dx;
      const oneMinusDy = 1 - dy;

      for (let c = 0; c < 3; c++) {
        const topVal = srcPixels[idx00 + c] * oneMinusDx + srcPixels[idx10 + c] * dx;
        const botVal = srcPixels[idx01 + c] * oneMinusDx + srcPixels[idx11 + c] * dx;
        outPixels[outIdx + c] = Math.round(topVal * oneMinusDy + botVal * dy);
      }
      outPixels[outIdx + 3] = 255;
    }
  }

  outCtx.putImageData(outData, 0, 0);
  logger.timeEnd('Perspective', 'WarpPerspective');
  return outCanvas;
}
