import { PDFArray, PDFName, PDFRawStream, decodePDFRawStream } from 'pdf-lib';
import type { PDFDocument, PDFPage, PDFStream } from 'pdf-lib';
import { logger } from '../core/logger';

/**
 * Remove the text that an edit replaces from a page's content stream, so the old words are
 * really gone (not just hidden under a white box): copy, search and screen readers then only
 * find the new text.
 *
 * A text-showing operator (Tj, TJ, ', ") is blanked only when pdf.js reports a text item
 * starting at the same point whose whole extent lies inside a box. Anything uncertain is left
 * alone; the caller verifies the result and flattens pages that still hide text.
 */

/** A text item in PDF user space, as reported by pdf.js */
export interface UserTextItem {
  x: number;
  y: number;
  /** End point of the text run along its direction */
  ex: number;
  ey: number;
}

export interface UserBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

type Matrix = [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
const mul = (m: Matrix, n: Matrix): Matrix => [
  m[0] * n[0] + m[1] * n[2],
  m[0] * n[1] + m[1] * n[3],
  m[2] * n[0] + m[3] * n[2],
  m[2] * n[1] + m[3] * n[3],
  m[4] * n[0] + m[5] * n[2] + n[4],
  m[4] * n[1] + m[5] * n[3] + n[5],
];

const isWhite = (c: number) => c === 0x00 || c === 0x09 || c === 0x0a || c === 0x0c || c === 0x0d || c === 0x20;
const isDelim = (c: number) => c === 0x28 || c === 0x29 || c === 0x3c || c === 0x3e || c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d || c === 0x2f || c === 0x25;

interface Token {
  kind: 'num' | 'str' | 'name' | 'array' | 'dict' | 'op' | 'other';
  start: number;
  end: number;
  value?: number;
  op?: string;
}

/** Tokenize a content stream into operands/operators with byte ranges (arrays and dicts kept whole) */
function* tokens(b: Uint8Array): Generator<Token> {
  let i = 0;
  const n = b.length;
  const skipString = (from: number) => {
    let depth = 0;
    for (let j = from; j < n; j++) {
      const c = b[j];
      if (c === 0x5c) j++; // backslash escape
      else if (c === 0x28) depth++;
      else if (c === 0x29 && --depth === 0) return j + 1;
    }
    return n;
  };
  const skipHex = (from: number) => {
    const end = b.indexOf(0x3e, from + 1);
    return end < 0 ? n : end + 1;
  };
  /** End of a balanced [ ] or << >> group starting at `from` */
  const skipGroup = (from: number, open: number, close: number, width: number) => {
    let depth = 0;
    for (let j = from; j < n; ) {
      const c = b[j];
      if (c === 0x28) {
        j = skipString(j);
        continue;
      }
      if (c === 0x25) {
        while (j < n && b[j] !== 0x0a && b[j] !== 0x0d) j++;
        continue;
      }
      if (width === 2 ? c === open && b[j + 1] === open : c === open) {
        depth++;
        j += width;
        continue;
      }
      if (width === 2 ? c === close && b[j + 1] === close : c === close) {
        depth--;
        j += width;
        if (depth === 0) return j;
        continue;
      }
      if (width === 2 && c === 0x3c) {
        j = skipHex(j); // hex string inside a dict
        continue;
      }
      j++;
    }
    return n;
  };

  while (i < n) {
    const c = b[i];
    if (isWhite(c)) {
      i++;
    } else if (c === 0x25) {
      while (i < n && b[i] !== 0x0a && b[i] !== 0x0d) i++;
    } else if (c === 0x28) {
      const end = skipString(i);
      yield { kind: 'str', start: i, end };
      i = end;
    } else if (c === 0x3c && b[i + 1] === 0x3c) {
      const end = skipGroup(i, 0x3c, 0x3e, 2);
      yield { kind: 'dict', start: i, end };
      i = end;
    } else if (c === 0x3c) {
      const end = skipHex(i);
      yield { kind: 'str', start: i, end };
      i = end;
    } else if (c === 0x5b) {
      const end = skipGroup(i, 0x5b, 0x5d, 1);
      yield { kind: 'array', start: i, end };
      i = end;
    } else if (c === 0x2f) {
      let j = i + 1;
      while (j < n && !isWhite(b[j]) && !isDelim(b[j])) j++;
      yield { kind: 'name', start: i, end: j };
      i = j;
    } else if (isDelim(c)) {
      yield { kind: 'other', start: i, end: i + 1 };
      i++;
    } else {
      let j = i;
      while (j < n && !isWhite(b[j]) && !isDelim(b[j])) j++;
      const word = String.fromCharCode(...b.subarray(i, j));
      const num = Number(word);
      if (word !== '' && !Number.isNaN(num)) {
        yield { kind: 'num', start: i, end: j, value: num };
      } else if (word === 'true' || word === 'false' || word === 'null') {
        yield { kind: 'other', start: i, end: j };
      } else {
        yield { kind: 'op', start: i, end: j, op: word };
        if (word === 'ID') {
          // Inline image data: binary until whitespace + "EI" + whitespace
          let k = j + 1;
          while (k < n - 2 && !(isWhite(b[k - 1]) && b[k] === 0x45 && b[k + 1] === 0x49 && (k + 2 >= n || isWhite(b[k + 2]) || isDelim(b[k + 2])))) k++;
          j = k + 2;
        }
      }
      i = Math.max(j, i + 1);
    }
  }
}

function pageContentBytes(doc: PDFDocument, page: PDFPage): Uint8Array | null {
  const contents = page.node.Contents();
  if (!contents) return null;
  const streams: PDFStream[] = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) streams.push(doc.context.lookup(contents.get(i)) as PDFStream);
  } else {
    streams.push(contents as PDFStream);
  }
  const parts: Uint8Array[] = [];
  for (const s of streams) {
    if (s instanceof PDFRawStream) parts.push(decodePDFRawStream(s).decode());
    else if ('getUnencodedContents' in s) parts.push((s as unknown as { getUnencodedContents(): Uint8Array }).getUnencodedContents());
    else return null;
  }
  const total = parts.reduce((a, p) => a + p.length + 1, 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
    out[o++] = 0x0a; // streams of one page are joined with whitespace
  }
  return out;
}

const inBox = (x: number, y: number, box: UserBox, tol: number) => x >= box.x0 - tol && x <= box.x1 + tol && y >= box.y0 - tol && y <= box.y1 + tol;

/**
 * Blank the text operators of `page` whose text lies fully inside one of `boxes`.
 * Returns how many operators were removed.
 */
export function removeTextInBoxes(doc: PDFDocument, page: PDFPage, boxes: UserBox[], items: UserTextItem[]): number {
  if (!boxes.length) return 0;
  let bytes: Uint8Array | null;
  try {
    bytes = pageContentBytes(doc, page);
  } catch (err) {
    logger.warn('PdfTextRemoval', 'Could not decode page content', err);
    return 0;
  }
  if (!bytes) return 0;

  // Byte ranges to replace and what with
  const cuts: { start: number; end: number; text: string }[] = [];
  const stack: Matrix[] = [];
  let ctm: Matrix = [...IDENTITY];
  let tm: Matrix = [...IDENTITY];
  let tlm: Matrix = [...IDENTITY];
  let leading = 0;
  let rise = 0;
  let operands: Token[] = [];

  const nextLine = (tx: number, ty: number) => {
    tlm = mul([1, 0, 0, 1, tx, ty], tlm);
    tm = [...tlm];
  };

  const consider = (operand: Token | undefined) => {
    if (!operand) return;
    const m = mul(mul([1, 0, 0, 1, 0, rise], tm), ctm);
    const x = m[4];
    const y = m[5];
    // The pdf.js item this text belongs to tells us how far it runs. pdf.js joins neighbouring
    // operators into one item, so the operator may start anywhere along the item's baseline.
    const item = items.find((it) => {
      const dx = it.ex - it.x;
      const dy = it.ey - it.y;
      const len2 = dx * dx + dy * dy;
      const t = len2 ? ((x - it.x) * dx + (y - it.y) * dy) / len2 : 0;
      if (t < -0.01 || t > 1.01) return false;
      return Math.hypot(it.x + t * dx - x, it.y + t * dy - y) < 0.6;
    });
    if (!item) return;
    if (boxes.some((box) => inBox(item.x, item.y, box, 1) && inBox(item.ex, item.ey, box, 1.5))) {
      cuts.push({ start: operand.start, end: operand.end, text: operand.kind === 'array' ? '[]' : '()' });
    }
  };

  for (const t of tokens(bytes)) {
    if (t.kind !== 'op') {
      operands.push(t);
      continue;
    }
    const num = (k: number) => operands[operands.length - k]?.value ?? 0;
    switch (t.op) {
      case 'q':
        stack.push([...ctm]);
        break;
      case 'Q':
        ctm = stack.pop() ?? ctm;
        break;
      case 'cm':
        ctm = mul([num(6), num(5), num(4), num(3), num(2), num(1)], ctm);
        break;
      case 'BT':
        tm = [...IDENTITY];
        tlm = [...IDENTITY];
        break;
      case 'Tm':
        tlm = [num(6), num(5), num(4), num(3), num(2), num(1)];
        tm = [...tlm];
        break;
      case 'Td':
        nextLine(num(2), num(1));
        break;
      case 'TD':
        leading = -num(1);
        nextLine(num(2), num(1));
        break;
      case 'TL':
        leading = num(1);
        break;
      case 'Ts':
        rise = num(1);
        break;
      case 'T*':
        nextLine(0, -leading);
        break;
      case 'Tj':
        consider(operands[operands.length - 1]);
        break;
      case 'TJ':
        consider(operands[operands.length - 1]);
        break;
      case "'":
        nextLine(0, -leading);
        consider(operands[operands.length - 1]);
        break;
      case '"':
        nextLine(0, -leading);
        consider(operands[operands.length - 1]);
        break;
    }
    operands = [];
  }

  if (!cuts.length) return 0;
  cuts.sort((a, b) => a.start - b.start);
  const enc = new TextEncoder();
  const pieces: Uint8Array[] = [];
  let pos = 0;
  for (const c of cuts) {
    pieces.push(bytes.subarray(pos, c.start), enc.encode(c.text));
    pos = c.end;
  }
  pieces.push(bytes.subarray(pos));
  const out = new Uint8Array(pieces.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of pieces) {
    out.set(p, o);
    o += p.length;
  }
  page.node.set(PDFName.of('Contents'), doc.context.register(doc.context.flateStream(out)));
  return cuts.length;
}
