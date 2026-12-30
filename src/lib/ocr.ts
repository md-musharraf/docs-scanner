import { createWorker, OEM } from 'tesseract.js';
import type { Worker } from 'tesseract.js';
import { get, set, del } from 'idb-keyval';
import workerUrl from 'tesseract.js/dist/worker.min.js?url';
import coreSimdUrl from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url';
import engUrl from '@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz?url';
import hinUrl from '@tesseract.js-data/hin/4.0.0_best_int/hin.traineddata.gz?url';
import { logger } from '../core/logger';

/**
 * On-device text recognition (OCR) with Tesseract's neural LSTM engine.
 * English and Hindi ship inside the app and work offline; other languages download once
 * (online) and are then kept on the device for offline use.
 */

export const OCR_LANGUAGES: { code: string; label: string }[] = [
  { code: 'eng', label: 'English' },
  { code: 'hin', label: 'हिन्दी Hindi' },
  { code: 'ben', label: 'বাংলা Bengali' },
  { code: 'urd', label: 'اردو Urdu' },
  { code: 'mar', label: 'मराठी Marathi' },
  { code: 'guj', label: 'ગુજરાતી Gujarati' },
  { code: 'pan', label: 'ਪੰਜਾਬੀ Punjabi' },
  { code: 'tam', label: 'தமிழ் Tamil' },
  { code: 'tel', label: 'తెలుగు Telugu' },
  { code: 'kan', label: 'ಕನ್ನಡ Kannada' },
  { code: 'mal', label: 'മലയാളം Malayalam' },
  { code: 'ara', label: 'العربية Arabic' },
  { code: 'spa', label: 'Español' },
  { code: 'fra', label: 'Français' },
  { code: 'deu', label: 'Deutsch' },
  { code: 'por', label: 'Português' },
  { code: 'rus', label: 'Русский' },
  { code: 'chi_sim', label: '简体中文' },
  { code: 'jpn', label: '日本語' },
];

const BUNDLED: Record<string, string> = { eng: engUrl, hin: hinUrl };
const CDN_LANG = (code: string) =>
  `https://cdn.jsdelivr.net/npm/@tesseract.js-data/${code}/4.0.0_best_int/${code}.traineddata.gz`;
const CDN_CORE_NO_SIMD = 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0/tesseract-core-lstm.wasm.js';
/** Tesseract's worker reads language data from this IndexedDB key (idb-keyval default store) */
const cacheKey = (code: string) => `./${code}.traineddata`;

export class OcrLanguageUnavailableError extends Error {
  readonly code: string;
  constructor(code: string) {
    super(`Connect to the internet once to download ${labelOf(code)} for offline use`);
    this.name = 'OcrLanguageUnavailableError';
    this.code = code;
  }
}

export const labelOf = (code: string) => OCR_LANGUAGES.find((l) => l.code === code)?.label ?? code;
export const isBundledLanguage = (code: string) => code in BUNDLED;

/** True when the language can be used offline right now */
export async function isLanguageReady(code: string): Promise<boolean> {
  return isBundledLanguage(code) || (await get(cacheKey(code))) !== undefined;
}

async function gunzipIfNeeded(bytes: Uint8Array): Promise<Uint8Array> {
  // Some servers already decode .gz for us; only inflate real gzip data
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes;
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Make a language available offline: unpack the bundled copy or download it once */
export async function ensureLanguage(code: string): Promise<void> {
  if ((await get(cacheKey(code))) !== undefined) return;
  const url = BUNDLED[code] ?? CDN_LANG(code);
  if (!BUNDLED[code] && !navigator.onLine) throw new OcrLanguageUnavailableError(code);
  let resp: Response;
  try {
    resp = await fetch(url);
  } catch {
    throw new OcrLanguageUnavailableError(code);
  }
  if (!resp.ok) throw new Error(`Could not download ${labelOf(code)} (${resp.status})`);
  await set(cacheKey(code), await gunzipIfNeeded(new Uint8Array(await resp.arrayBuffer())));
}

export async function removeLanguage(code: string): Promise<void> {
  if (!isBundledLanguage(code)) await del(cacheKey(code));
}

const SIMD_TEST = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]);

/** The worker is a blob: URL, so every script path it imports must be absolute */
const absolute = (url: string) => new URL(url, location.href).href;

export type OcrPsmMode = 'auto' | 'single_block' | 'single_column' | 'sparse' | 'single_line';

export const OCR_PSM_MODES: { id: OcrPsmMode; value: string; label: string; hint: string }[] = [
  { id: 'auto', value: '3', label: 'Auto Layout', hint: 'Best for general pages and mixed layouts' },
  { id: 'single_block', value: '6', label: 'Single Block', hint: 'Receipts, letters, paragraphs, screenshots' },
  { id: 'single_column', value: '4', label: 'Single Column', hint: 'Forms, bills, and vertical lists' },
  { id: 'sparse', value: '11', label: 'Sparse Text', hint: 'Business cards, signs, scattered labels' },
  { id: 'single_line', value: '7', label: 'Single Line', hint: 'One line, code, or serial number' },
];

export interface OcrOptions {
  psm?: OcrPsmMode;
  preprocess?: boolean;
  onProgress?: (progress: number) => void;
}

export interface OcrStats {
  avgConfidence: number;
  wordCount: number;
  charCount: number;
  lineCount: number;
  lowConfidenceCount: number;
}

export function computeOcrStats(lines: OcrLine[]): OcrStats {
  const valid = lines.filter((l) => l.text.trim().length > 0);
  const fullText = valid.map((l) => l.text).join('\n').trim();
  const wordCount = fullText ? fullText.split(/\s+/).filter(Boolean).length : 0;
  const avgConfidence = valid.length
    ? Math.round(valid.reduce((sum, l) => sum + l.confidence, 0) / valid.length)
    : 0;
  const lowConfidenceCount = valid.filter((l) => l.confidence < 70).length;
  return {
    avgConfidence,
    wordCount,
    charCount: fullText.length,
    lineCount: valid.length,
    lowConfidenceCount,
  };
}

/**
 * Prepare a photo/canvas for sharper OCR: upscales tiny images, removes alpha onto white,
 * and applies gentle percentile contrast stretching on luminance while letting Tesseract's
 * Sauvola thresholding handle shadows and uneven lighting.
 * Caller disposes the returned canvas (width = height = 0).
 */
export function preprocessCanvasForOcr(source: HTMLImageElement | HTMLCanvasElement): HTMLCanvasElement {
  const srcW = source instanceof HTMLImageElement ? (source.naturalWidth || source.width) : source.width;
  const srcH = source instanceof HTMLImageElement ? (source.naturalHeight || source.height) : source.height;
  const longSide = Math.max(1, srcW, srcH);
  // Upscale low-res screenshots/crops so small glyphs hit Tesseract's sweet spot; cap for mobile RAM
  let scale = 1;
  if (longSide < 1200) scale = Math.min(2.5, 1600 / longSide);
  else if (longSide > 2600) scale = 2600 / longSide;

  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return canvas;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, width, height);

  const imgData = ctx.getImageData(0, 0, width, height);
  const d = imgData.data;
  const hist = new Uint32Array(256);
  const total = width * height;
  for (let i = 0; i < d.length; i += 4) {
    hist[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8]++;
  }
  // Flip polarity for dark-mode screenshots / light text on dark backgrounds
  let acc = 0;
  let median = 255;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total / 2) {
      median = v;
      break;
    }
  }
  const invert = median < 96;

  // Percentile stretch (1%..99%) to maximize ink-to-paper separation
  let low = 0;
  let high = 255;
  acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v];
    if (acc >= total * 0.01) {
      low = v;
      break;
    }
  }
  acc = 0;
  for (let v = 255; v >= 0; v--) {
    acc += hist[v];
    if (acc >= total * 0.01) {
      high = v;
      break;
    }
  }
  const range = Math.max(24, high - low);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) {
    let stretched = Math.min(255, Math.max(0, Math.round(((v - low) * 255) / range)));
    if (invert) stretched = 255 - stretched;
    lut[v] = stretched;
  }
  for (let i = 0; i < d.length; i += 4) {
    const g = lut[(d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8];
    d[i] = g;
    d[i + 1] = g;
    d[i + 2] = g;
  }
  ctx.putImageData(imgData, 0, 0);
  return canvas;
}

/** Normalize optional callback vs options object for backward compatibility */
function normalizeOptions(opt?: ((progress: number) => void) | OcrOptions): OcrOptions {
  return typeof opt === 'function' ? { onProgress: opt } : (opt ?? {});
}

// ponytail: one worker for the last language set; a pool if OCR ever runs in parallel
let current: { key: string; worker: Promise<Worker>; psm: string } | null = null;
let progressListener: ((progress: number) => void) | null = null;

async function getWorker(langs: string[], psmMode: OcrPsmMode = 'auto'): Promise<Worker> {
  const key = langs.join('+');
  const psmValue = OCR_PSM_MODES.find((m) => m.id === psmMode)?.value ?? '3';
  if (current?.key === key) {
    const w = await current.worker;
    if (current && current.key === key && current.psm !== psmValue) {
      await w.setParameters({ tessedit_pageseg_mode: psmValue as never });
      current.psm = psmValue;
    }
    return w;
  }
  if (current) {
    const old = current.worker;
    current = null;
    old.then((w) => w.terminate()).catch(() => {});
  }
  for (const code of langs) await ensureLanguage(code);

  // Devices without WebAssembly SIMD (WebView older than 2021) need the slower core from the CDN
  const corePath = WebAssembly.validate(SIMD_TEST) ? absolute(coreSimdUrl) : CDN_CORE_NO_SIMD;
  const worker = createWorker(key, OEM.LSTM_ONLY, {
    workerPath: absolute(workerUrl),
    corePath,
    logger: (m) => {
      if (m.status === 'recognizing text') progressListener?.(m.progress);
    },
  }).then(async (w) => {
    // Sauvola (local) thresholding: shadows and uneven light on phone photos no longer wipe out
    // words the way the default global Otsu does, and clean pages read the same or better
    await w.setParameters({
      thresholding_method: '2',
      tessedit_pageseg_mode: psmValue as never,
    });
    return w;
  });
  current = { key, worker, psm: psmValue };
  worker.catch((err) => {
    logger.error('OCR', 'Could not start OCR engine', err);
    if (current?.worker === worker) current = null;
  });
  return worker;
}

/** Load an image source into a preprocessed disposable canvas when requested */
async function maybePreprocess(
  image: HTMLCanvasElement | Blob | string,
  enabled?: boolean
): Promise<{ target: HTMLCanvasElement | Blob | string; dispose?: () => void }> {
  if (!enabled) return { target: image };
  let tempUrl = '';
  try {
    let source: HTMLCanvasElement | HTMLImageElement;
    if (image instanceof HTMLCanvasElement) {
      source = image;
    } else {
      tempUrl = image instanceof Blob ? URL.createObjectURL(image) : '';
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Could not load image for OCR preprocessing'));
        img.src = tempUrl || (image as string);
      });
      source = img;
    }
    const processed = preprocessCanvasForOcr(source);
    return {
      target: processed,
      dispose: () => {
        processed.width = 0;
        processed.height = 0;
        if (tempUrl) URL.revokeObjectURL(tempUrl);
      },
    };
  } catch {
    if (tempUrl) URL.revokeObjectURL(tempUrl);
    return { target: image };
  }
}

/** PDF render scale for OCR: 300 dpi (Tesseract's sweet spot, keeps 300 dpi scans sharp), capped for phone memory */
export const ocrRenderScale = (size: { width: number; height: number }) =>
  Math.min(300 / 72, 3500 / Math.max(size.width, size.height));

export interface OcrLine {
  text: string;
  /** Pixel box in the recognized image */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  /** Pixel y of the text baseline */
  baseline: number;
  confidence: number;
}

export interface OcrResult {
  text: string;
  lines: OcrLine[];
}

/** Recognize text in an image or canvas. Lines come back in reading order with pixel boxes. */
export async function recognizeText(
  image: HTMLCanvasElement | Blob | string,
  langs: string[],
  onProgressOrOptions?: ((progress: number) => void) | OcrOptions
): Promise<OcrResult> {
  const opts = normalizeOptions(onProgressOrOptions);
  const worker = await getWorker(langs.length ? langs : ['eng'], opts.psm);
  const prep = await maybePreprocess(image, opts.preprocess);
  progressListener = opts.onProgress ?? null;
  try {
    const { data } = await worker.recognize(prep.target, {}, { text: true, blocks: true });
    const lines: OcrLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const para of block.paragraphs) {
        for (const line of para.lines) {
          const text = line.text.replace(/\s+$/, '');
          if (!text.trim()) continue;
          const { x0, y0, x1, y1 } = line.bbox;
          const b = line.baseline;
          // Baseline at the line's horizontal middle (lines can be slightly tilted on scans)
          const baseline = b && b.x1 !== b.x0 ? b.y0 + ((b.y1 - b.y0) * ((x0 + x1) / 2 - b.x0)) / (b.x1 - b.x0) : y1;
          lines.push({ text, x0, y0, x1, y1, baseline: Math.min(y1, Math.max(y0, baseline)), confidence: line.confidence });
        }
      }
    }
    return { text: data.text.trim(), lines };
  } finally {
    progressListener = null;
    prep.dispose?.();
  }
}

/** Recognize an image and return its text as an invisible, selectable one-page PDF (no image) */
export async function recognizeTextLayer(
  image: HTMLCanvasElement | Blob | string,
  langs: string[],
  onProgressOrOptions?: ((progress: number) => void) | OcrOptions
): Promise<Uint8Array> {
  const opts = normalizeOptions(onProgressOrOptions);
  const worker = await getWorker(langs.length ? langs : ['eng'], opts.psm);
  const prep = await maybePreprocess(image, opts.preprocess);
  progressListener = opts.onProgress ?? null;
  try {
    const { data } = await worker.recognize(prep.target, { pdfTextOnly: true }, { pdf: true });
    if (!data.pdf) throw new Error('OCR produced no text layer');
    return new Uint8Array(data.pdf);
  } finally {
    progressListener = null;
    prep.dispose?.();
  }
}
