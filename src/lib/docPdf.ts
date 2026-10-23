import { PDFDocument, StandardFonts, PageSizes, rgb } from 'pdf-lib';
import type { PDFFont, PDFImage } from 'pdf-lib';
import { canEncode } from './pdfCreate';
import { ensureJpegOrPngDataUrl } from './pdfEngine';
import { resolveImageSizes, blocksToText } from './richText';
import type { DocBlock, Run, Align } from './richText';
import { logger } from '../core/logger';

/**
 * Lay out editor blocks on A4 pages. Latin text becomes real (selectable) PDF text; scripts the
 * standard PDF fonts can't encode (Hindi, Bengali, Arabic, CJK…) are drawn sharply as images.
 */

interface TextStyle {
  size: number;
  bold: boolean;
  italic: boolean;
  underline: boolean;
}

type Op =
  | { kind: 'text'; x: number; y: number; text: string; style: TextStyle }
  | { kind: 'line'; x1: number; y1: number; x2: number; y2: number; width: number }
  | { kind: 'rect'; x: number; y: number; w: number; h: number }
  | { kind: 'image'; x: number; y: number; w: number; h: number; src: string };

type Measure = (text: string, style: TextStyle) => number;

interface Fragment {
  text: string;
  style: TextStyle;
  width: number;
  space: boolean;
}

const PARA = {
  p: { size: 11, before: 0, after: 7, bold: false },
  h1: { size: 22, before: 12, after: 8, bold: true },
  h2: { size: 17, before: 10, after: 6, bold: true },
  h3: { size: 14, before: 8, after: 5, bold: true },
};

/** Greedy word wrap of styled runs; '\n' forces a break */
function wrapRuns(runs: Run[], base: Omit<TextStyle, 'underline'>, maxWidth: number, measure: Measure): { frags: Fragment[]; hard: boolean }[] {
  const lines: { frags: Fragment[]; hard: boolean }[] = [];
  let line: Fragment[] = [];
  let width = 0;
  const finish = (hard: boolean) => {
    while (line.length && line[line.length - 1].space) line.pop();
    lines.push({ frags: line, hard });
    line = [];
    width = 0;
  };

  for (const run of runs) {
    const style: TextStyle = { size: base.size, bold: base.bold || !!run.bold, italic: base.italic || !!run.italic, underline: !!run.underline };
    for (const token of run.text.replace(/\t/g, '    ').split(/(\n| +)/)) {
      if (!token) continue;
      if (token === '\n') {
        finish(true);
        continue;
      }
      const space = token.trim() === '';
      if (space && !line.length) continue;
      let w = measure(token, style);
      if (!space && width + w > maxWidth && line.length) finish(false);
      if (!space && w > maxWidth) {
        // Hard-break words wider than the line
        let rest = token;
        while (measure(rest, style) > maxWidth && rest.length > 1) {
          let cut = rest.length - 1;
          while (cut > 1 && measure(rest.slice(0, cut), style) > maxWidth) cut--;
          line.push({ text: rest.slice(0, cut), style, width: measure(rest.slice(0, cut), style), space: false });
          finish(false);
          rest = rest.slice(cut);
        }
        w = measure(rest, style);
        line.push({ text: rest, style, width: w, space: false });
        width += w;
        continue;
      }
      line.push({ text: token, style, width: w, space });
      width += w;
    }
  }
  if (line.length || !lines.length) finish(true);
  return lines;
}

function layout(blocks: DocBlock[], measure: Measure): Op[][] {
  const [pageW, pageH] = PageSizes.A4;
  const margin = 56;
  const contentW = pageW - margin * 2;
  const bottom = pageH - margin;
  const pages: Op[][] = [[]];
  let y = margin;
  let listIndex = 0;

  const page = () => pages[pages.length - 1];
  const newPage = () => {
    pages.push([]);
    y = margin;
  };
  const ensure = (h: number) => {
    if (y + h > bottom && y > margin) newPage();
  };

  const drawLines = (lines: ReturnType<typeof wrapRuns>, x0: number, maxWidth: number, align: Align, lh: number, size: number) => {
    for (const ln of lines) {
      ensure(lh);
      const baseline = y + size * 1.0;
      const used = ln.frags.reduce((a, f) => a + f.width, 0);
      const spaces = ln.frags.filter((f) => f.space).length;
      let x = x0 + (align === 'center' ? (maxWidth - used) / 2 : align === 'right' ? maxWidth - used : 0);
      const extra = align === 'justify' && !ln.hard && spaces ? (maxWidth - used) / spaces : 0;
      for (const f of ln.frags) {
        if (f.space) {
          x += f.width + extra;
          continue;
        }
        page().push({ kind: 'text', x, y: baseline, text: f.text, style: f.style });
        if (f.style.underline) page().push({ kind: 'line', x1: x, y1: baseline + size * 0.12, x2: x + f.width, y2: baseline + size * 0.12, width: Math.max(0.5, size / 16) });
        x += f.width;
      }
      y += lh;
    }
  };

  for (const b of blocks) {
    if (b.type === 'pagebreak') {
      if (page().length) newPage();
      continue;
    }
    if (b.type === 'image') {
      let w = Math.min(contentW, b.width * 0.75); // CSS px -> pt
      let h = (w * b.height) / Math.max(1, b.width);
      if (h > (bottom - margin) * 0.9) {
        h = (bottom - margin) * 0.9;
        w = (h * b.width) / Math.max(1, b.height);
      }
      ensure(h);
      page().push({ kind: 'image', x: margin + (contentW - w) / 2, y, w, h, src: b.src });
      y += h + 8;
      continue;
    }
    if (b.type === 'table') {
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      const colW = contentW / cols;
      const pad = 4;
      const size = 10;
      const lh = size * 1.3;
      for (const row of b.rows) {
        const wrapped = Array.from({ length: cols }, (_, c) => wrapRuns(row[c] || [], { size, bold: false, italic: false }, colW - pad * 2, measure));
        const rowH = Math.max(...wrapped.map((l) => l.length)) * lh + pad * 2;
        ensure(rowH);
        const top = y;
        wrapped.forEach((lines, c) => {
          page().push({ kind: 'rect', x: margin + c * colW, y: top, w: colW, h: rowH });
          y = top + pad;
          drawLines(lines, margin + c * colW + pad, colW - pad * 2, 'left', lh, size);
        });
        y = top + rowH;
      }
      y += 8;
      listIndex = 0;
      continue;
    }

    const spec = PARA[b.style];
    const lh = spec.size * (b.style === 'p' ? 1.4 : 1.25);
    y += page().length ? spec.before : 0;
    if (b.list) {
      listIndex++;
      const indent = 20;
      const lines = wrapRuns(b.runs, { size: spec.size, bold: spec.bold, italic: false }, contentW - indent, measure);
      ensure(lh);
      const marker = b.list.ordered ? `${listIndex}.` : '•';
      page().push({ kind: 'text', x: margin + indent - 6 - measure(marker, { ...spec, italic: false, underline: false }), y: y + spec.size, text: marker, style: { size: spec.size, bold: spec.bold, italic: false, underline: false } });
      drawLines(lines, margin + indent, contentW - indent, b.align, lh, spec.size);
      y += 3;
    } else {
      listIndex = 0;
      if (!b.runs.length) {
        y += lh;
      } else {
        drawLines(wrapRuns(b.runs, { size: spec.size, bold: spec.bold, italic: false }, contentW, measure), margin, contentW, b.align, lh, spec.size);
      }
      y += spec.after;
    }
  }
  return pages;
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Image could not be loaded'));
    img.src = src;
  });

export async function documentToPDF(
  input: DocBlock[],
  title = ''
): Promise<{ bytes: Uint8Array; pageCount: number; selectableText: boolean }> {
  logger.time('DocumentToPDF');
  const blocks = await resolveImageSizes(input);
  const pdfDoc = await PDFDocument.create();
  if (title) pdfDoc.setTitle(title);
  pdfDoc.setCreator('DocuCraft PDF');
  const [pageW, pageH] = PageSizes.A4;

  const fonts = {
    regular: await pdfDoc.embedFont(StandardFonts.Helvetica),
    bold: await pdfDoc.embedFont(StandardFonts.HelveticaBold),
    italic: await pdfDoc.embedFont(StandardFonts.HelveticaOblique),
    boldItalic: await pdfDoc.embedFont(StandardFonts.HelveticaBoldOblique),
  };
  const fontFor = (s: TextStyle): PDFFont => (s.bold ? (s.italic ? fonts.boldItalic : fonts.bold) : s.italic ? fonts.italic : fonts.regular);
  const selectableText = canEncode(fonts.regular, blocksToText(blocks).replace(/•/g, ''));

  if (selectableText) {
    const pages = layout(blocks, (t, s) => fontFor(s).widthOfTextAtSize(t, s.size));
    const embedded = new Map<string, PDFImage>();
    for (const ops of pages) {
      const page = pdfDoc.addPage([pageW, pageH]);
      for (const op of ops) {
        if (op.kind === 'text') {
          page.drawText(op.text, { x: op.x, y: pageH - op.y, size: op.style.size, font: fontFor(op.style), color: rgb(0.08, 0.08, 0.1) });
        } else if (op.kind === 'line') {
          page.drawLine({ start: { x: op.x1, y: pageH - op.y1 }, end: { x: op.x2, y: pageH - op.y2 }, thickness: op.width, color: rgb(0.08, 0.08, 0.1) });
        } else if (op.kind === 'rect') {
          page.drawRectangle({ x: op.x, y: pageH - op.y - op.h, width: op.w, height: op.h, borderColor: rgb(0.6, 0.6, 0.6), borderWidth: 0.5 });
        } else {
          let img = embedded.get(op.src);
          if (!img) {
            const safe = await ensureJpegOrPngDataUrl(op.src);
            img = safe.startsWith('data:image/png') ? await pdfDoc.embedPng(safe) : await pdfDoc.embedJpg(safe);
            embedded.set(op.src, img);
          }
          page.drawImage(img, { x: op.x, y: pageH - op.y - op.h, width: op.w, height: op.h });
        }
      }
    }
  } else {
    // Draw each page on a canvas with the system fonts, which cover every script
    const scale = 3;
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(pageW * scale);
    canvas.height = Math.round(pageH * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context not available');
    const cssFont = (s: TextStyle) => `${s.italic ? 'italic ' : ''}${s.bold ? 'bold ' : ''}${s.size}px sans-serif`;
    const pages = layout(blocks, (t, s) => {
      ctx.font = cssFont(s);
      return ctx.measureText(t).width;
    });
    const images = new Map<string, HTMLImageElement>();
    try {
      for (const ops of pages) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.setTransform(scale, 0, 0, scale, 0, 0);
        for (const op of ops) {
          if (op.kind === 'text') {
            ctx.font = cssFont(op.style);
            ctx.fillStyle = '#141419';
            ctx.fillText(op.text, op.x, op.y);
          } else if (op.kind === 'line' || op.kind === 'rect') {
            ctx.strokeStyle = op.kind === 'rect' ? '#999999' : '#141419';
            ctx.lineWidth = op.kind === 'rect' ? 0.5 : op.width;
            if (op.kind === 'rect') {
              ctx.strokeRect(op.x, op.y, op.w, op.h);
            } else {
              ctx.beginPath();
              ctx.moveTo(op.x1, op.y1);
              ctx.lineTo(op.x2, op.y2);
              ctx.stroke();
            }
          } else {
            let img = images.get(op.src);
            if (!img) {
              img = await loadImage(op.src);
              images.set(op.src, img);
            }
            ctx.drawImage(img, op.x, op.y, op.w, op.h);
          }
        }
        const jpg = await pdfDoc.embedJpg(canvas.toDataURL('image/jpeg', 0.9));
        pdfDoc.addPage([pageW, pageH]).drawImage(jpg, { x: 0, y: 0, width: pageW, height: pageH });
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  const bytes = await pdfDoc.save();
  logger.timeEnd('DocPdf', 'DocumentToPDF');
  return { bytes, pageCount: pdfDoc.getPageCount(), selectableText };
}
