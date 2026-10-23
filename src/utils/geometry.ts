import type { Point, CornerQuad } from '../core/types';

/**
 * Euclidean distance between two 2D points
 */
export function euclideanDistance(p1: Point, p2: Point): number {
  const dx = p1.x - p2.x;
  const dy = p1.y - p2.y;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Get default quad corners with an optional margin percentage
 */
export function calculateDefaultCorners(
  width: number,
  height: number,
  marginRatio: number = 0.04
): CornerQuad {
  const mx = width * marginRatio;
  const my = height * marginRatio;
  return {
    topLeft: { x: mx, y: my },
    topRight: { x: width - mx, y: my },
    bottomRight: { x: width - mx, y: height - my },
    bottomLeft: { x: mx, y: height - my },
  };
}

/**
 * Clamp point within canvas dimensions
 */
export function clampPoint(p: Point, width: number, height: number): Point {
  return {
    x: Math.max(0, Math.min(width, p.x)),
    y: Math.max(0, Math.min(height, p.y)),
  };
}

/**
 * Check if a 4-point polygon is strictly convex
 */
export function isConvexPolygon(points: Point[]): boolean {
  if (points.length < 4) return false;
  let sign = 0;

  for (let i = 0; i < points.length; i++) {
    const p1 = points[i];
    const p2 = points[(i + 1) % points.length];
    const p3 = points[(i + 2) % points.length];

    const dx1 = p2.x - p1.x;
    const dy1 = p2.y - p1.y;
    const dx2 = p3.x - p2.x;
    const dy2 = p3.y - p2.y;

    const crossProduct = dx1 * dy2 - dy1 * dx2;
    if (crossProduct !== 0) {
      const currentSign = crossProduct > 0 ? 1 : -1;
      if (sign === 0) {
        sign = currentSign;
      } else if (sign !== currentSign) {
        return false; // Cross products have different signs -> concave or self-intersecting
      }
    }
  }

  return true;
}

/**
 * Calculate polygon area using Shoelace formula
 */
export function polygonArea(points: Point[]): number {
  let area = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    area += points[i].x * points[j].y;
    area -= points[j].x * points[i].y;
  }
  return Math.abs(area) / 2;
}

/**
 * Validates if the quadrilateral has plausible geometric dimensions and convexity for a document
 */
export function isValidQuad(
  quad: CornerQuad,
  width: number,
  height: number,
  minRatio: number = 0.15
): boolean {
  const widthTop = euclideanDistance(quad.topLeft, quad.topRight);
  const widthBot = euclideanDistance(quad.bottomLeft, quad.bottomRight);
  const heightLeft = euclideanDistance(quad.topLeft, quad.bottomLeft);
  const heightRight = euclideanDistance(quad.topRight, quad.bottomRight);

  const minW = width * minRatio;
  const minH = height * minRatio;

  if (widthTop < minW || widthBot < minW || heightLeft < minH || heightRight < minH) {
    return false;
  }

  const points = [quad.topLeft, quad.topRight, quad.bottomRight, quad.bottomLeft];
  return isConvexPolygon(points);
}

/**
 * Get the midpoints of the four edges of a quadrilateral
 */
export function getQuadMidpoints(quad: CornerQuad): {
  top: Point;
  right: Point;
  bottom: Point;
  left: Point;
} {
  return {
    top: {
      x: (quad.topLeft.x + quad.topRight.x) / 2,
      y: (quad.topLeft.y + quad.topRight.y) / 2,
    },
    right: {
      x: (quad.topRight.x + quad.bottomRight.x) / 2,
      y: (quad.topRight.y + quad.bottomRight.y) / 2,
    },
    bottom: {
      x: (quad.bottomLeft.x + quad.bottomRight.x) / 2,
      y: (quad.bottomLeft.y + quad.bottomRight.y) / 2,
    },
    left: {
      x: (quad.topLeft.x + quad.bottomLeft.x) / 2,
      y: (quad.topLeft.y + quad.bottomLeft.y) / 2,
    },
  };
}

/**
 * Rotate a quad clockwise by 90, 180, or 270 degrees around image dimensions
 */
export function rotateQuad(
  quad: CornerQuad,
  angleDegrees: number,
  srcWidth: number,
  srcHeight: number
): CornerQuad {
  const normAngle = ((angleDegrees % 360) + 360) % 360;
  if (normAngle === 0) return { ...quad };

  const rotatePoint = (p: Point): Point => {
    if (normAngle === 90) {
      return { x: srcHeight - p.y, y: p.x };
    } else if (normAngle === 180) {
      return { x: srcWidth - p.x, y: srcHeight - p.y };
    } else if (normAngle === 270) {
      return { x: p.y, y: srcWidth - p.x };
    }
    return p;
  };

  if (normAngle === 90) {
    return {
      topLeft: rotatePoint(quad.bottomLeft),
      topRight: rotatePoint(quad.topLeft),
      bottomRight: rotatePoint(quad.topRight),
      bottomLeft: rotatePoint(quad.bottomRight),
    };
  } else if (normAngle === 180) {
    return {
      topLeft: rotatePoint(quad.bottomRight),
      topRight: rotatePoint(quad.bottomLeft),
      bottomRight: rotatePoint(quad.topLeft),
      bottomLeft: rotatePoint(quad.topRight),
    };
  } else if (normAngle === 270) {
    return {
      topLeft: rotatePoint(quad.topRight),
      topRight: rotatePoint(quad.bottomRight),
      bottomRight: rotatePoint(quad.bottomLeft),
      bottomLeft: rotatePoint(quad.topLeft),
    };
  }

  return { ...quad };
}

/**
 * Solve 8 linear equations using Gaussian elimination to find 3x3 Homography Matrix
 */
export function solvePerspectiveTransform(src: Point[], dst: Point[]): number[] {
  const a: number[][] = [];
  const b: number[] = [];

  for (let i = 0; i < 4; i++) {
    const sx = src[i].x;
    const sy = src[i].y;
    const dx = dst[i].x;
    const dy = dst[i].y;

    a.push([sx, sy, 1, 0, 0, 0, -dx * sx, -dx * sy]);
    b.push(dx);

    a.push([0, 0, 0, sx, sy, 1, -dy * sx, -dy * sy]);
    b.push(dy);
  }

  const n = 8;
  for (let i = 0; i < n; i++) {
    let maxRow = i;
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(a[k][i]) > Math.abs(a[maxRow][i])) {
        maxRow = k;
      }
    }

    const tempA = a[i];
    a[i] = a[maxRow];
    a[maxRow] = tempA;

    const tempB = b[i];
    b[i] = b[maxRow];
    b[maxRow] = tempB;

    for (let k = i + 1; k < n; k++) {
      const c = -a[k][i] / a[i][i];
      for (let j = i; j < n; j++) {
        if (i === j) {
          a[k][j] = 0;
        } else {
          a[k][j] += c * a[i][j];
        }
      }
      b[k] += c * b[i];
    }
  }

  const h = new Array(9);
  h[8] = 1;

  for (let i = n - 1; i >= 0; i--) {
    let sum = 0;
    for (let j = i + 1; j < n; j++) {
      sum += a[i][j] * h[j];
    }
    h[i] = (b[i] - sum) / a[i][i];
  }

  return h;
}

/**
 * Universal memory-safe canvas rotation (90, 180, 270 deg)
 */
export function rotateImageCanvas(
  source: HTMLImageElement | HTMLCanvasElement,
  angleDegrees: number = 90
): HTMLCanvasElement {
  const norm = ((angleDegrees % 360) + 360) % 360;
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth || source.width : source.width;
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight || source.height : source.height;

  const canvas = document.createElement('canvas');
  if (norm === 90 || norm === 270) {
    canvas.width = srcH;
    canvas.height = srcW;
  } else {
    canvas.width = srcW;
    canvas.height = srcH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((norm * Math.PI) / 180);
  ctx.drawImage(source, -srcW / 2, -srcH / 2);

  return canvas;
}

/**
 * Memory-safe canvas destruction to prevent memory bloat
 */
export function disposeCanvas(canvas: HTMLCanvasElement | null | undefined): void {
  if (!canvas) return;
  try {
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    canvas.width = 0;
    canvas.height = 0;
  } catch {
    // Ignore dispose errors
  }
}

type Vec3 = [number, number, number];
const det3 = (a: Vec3, b: Vec3, c: Vec3) =>
  a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0]);

/**
 * True width/height of the rectangle photographed as `quad` (Zhang & He, "Whiteboard scanning
 * and image enhancement", 2007), taking the camera axis through the photo's centre. The focal
 * length comes from the two vanishing points when both are well defined, otherwise a typical
 * phone main camera is assumed. NaN for degenerate quads.
 */
export function pageAspectRatio(quad: CornerQuad, imageWidth: number, imageHeight: number): number {
  const L = Math.max(imageWidth, imageHeight);
  const h = (p: Point): Vec3 => [p.x - imageWidth / 2, p.y - imageHeight / 2, 1];
  const m1 = h(quad.topLeft);
  const m2 = h(quad.topRight);
  const m3 = h(quad.bottomLeft);
  const m4 = h(quad.bottomRight);
  const k2 = det3(m1, m4, m3) / det3(m2, m4, m3);
  const k3 = det3(m1, m4, m2) / det3(m3, m4, m2);
  // Directions of the top and left sides in camera space
  const n2 = m2.map((v, i) => k2 * v - m1[i]);
  const n3 = m3.map((v, i) => k3 * v - m1[i]);

  // ponytail: 0.8 x long side ~ a 26 mm-equivalent lens; zoomed shots are under-corrected
  let f2 = (0.8 * L) ** 2;
  const strong = (n: number[]) => Math.abs(n[2]) * L > 0.1 * Math.hypot(n[0], n[1]);
  const f2Est = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  if (strong(n2) && strong(n3) && f2Est > (0.45 * L) ** 2 && f2Est < (2 * L) ** 2) f2 = f2Est;

  return Math.sqrt(((n2[0] ** 2 + n2[1] ** 2) / f2 + n2[2] ** 2) / ((n3[0] ** 2 + n3[1] ** 2) / f2 + n3[2] ** 2));
}

/**
 * Output size for flattening a quad. Given the photo's size, the page's real proportions are
 * restored, so a page shot at an angle doesn't come out squashed; otherwise the longest
 * measured edges are used.
 */
export function estimatePerspectiveDimensions(
  quad: CornerQuad,
  maxDim: number = 2560,
  imageSize?: { width: number; height: number }
): { width: number; height: number } {
  const { topLeft, topRight, bottomRight, bottomLeft } = quad;

  const topW = euclideanDistance(topLeft, topRight);
  const botW = euclideanDistance(bottomLeft, bottomRight);
  const leftH = euclideanDistance(topLeft, bottomLeft);
  const rightH = euclideanDistance(topRight, bottomRight);

  // Maximum measured widths and heights
  let w = Math.max(topW, botW);
  let h = Math.max(leftH, rightH);
  const ratio = imageSize ? pageAspectRatio(quad, imageSize.width, imageSize.height) : NaN;
  if (Number.isFinite(ratio) && ratio > 0) {
    // Keep the measured resolution along one side and restore the other
    if (ratio < w / h) h = w / ratio;
    else w = h * ratio;
  }
  let targetWidth = Math.max(120, Math.round(w));
  let targetHeight = Math.max(120, Math.round(h));

  // Bound maximum dimensions to avoid memory overload on mobile
  if (targetWidth > maxDim || targetHeight > maxDim) {
    const scale = Math.min(maxDim / targetWidth, maxDim / targetHeight);
    targetWidth = Math.max(120, Math.round(targetWidth * scale));
    targetHeight = Math.max(120, Math.round(targetHeight * scale));
  }

  return { width: targetWidth, height: targetHeight };
}

/**
 * Convert screen client coordinates to image natural coordinates safely
 */
export function screenToNatural(
  clientX: number,
  clientY: number,
  displayRect: { left: number; top: number; width: number; height: number },
  naturalSize: { width: number; height: number }
): Point {
  if (displayRect.width <= 0 || displayRect.height <= 0) {
    return { x: 0, y: 0 };
  }
  const relX = clientX - displayRect.left;
  const relY = clientY - displayRect.top;
  const clampedX = Math.max(0, Math.min(displayRect.width, relX));
  const clampedY = Math.max(0, Math.min(displayRect.height, relY));

  return {
    x: (clampedX / displayRect.width) * naturalSize.width,
    y: (clampedY / displayRect.height) * naturalSize.height,
  };
}

/**
 * Convert image natural coordinates to screen display coordinates safely
 */
export function naturalToScreen(
  point: Point,
  displayRect: { width: number; height: number },
  naturalSize: { width: number; height: number }
): Point {
  if (naturalSize.width <= 0 || naturalSize.height <= 0) {
    return { x: 0, y: 0 };
  }
  return {
    x: (point.x / naturalSize.width) * displayRect.width,
    y: (point.y / naturalSize.height) * displayRect.height,
  };
}


