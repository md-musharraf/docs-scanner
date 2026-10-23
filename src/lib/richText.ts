/**
 * One small document model shared by the Word editor, .docx import/export and PDF export.
 * Editor HTML is always rebuilt from these blocks, which also strips anything unsafe or
 * unsupported from pasted, imported or AI-written HTML.
 */

export interface Run {
  /** May contain '\n' for a line break inside the paragraph */
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

export type Align = 'left' | 'center' | 'right' | 'justify';
export type ParagraphStyle = 'p' | 'h1' | 'h2' | 'h3';

export type DocBlock =
  | { type: 'paragraph'; style: ParagraphStyle; align: Align; runs: Run[]; list?: { ordered: boolean } }
  | { type: 'table'; rows: Run[][][] }
  | { type: 'image'; src: string; width: number; height: number }
  | { type: 'pagebreak' };

const BLOCK_TAGS = new Set(['P', 'DIV', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'UL', 'OL', 'LI', 'TABLE', 'HR', 'BLOCKQUOTE', 'PRE', 'SECTION', 'ARTICLE', 'HEADER', 'FOOTER']);
const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'HEAD', 'TITLE', 'META', 'LINK', 'NOSCRIPT', 'TEMPLATE', 'IFRAME', 'OBJECT', 'SVG']);

interface Marks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
}

function marksOf(el: HTMLElement, inherited: Marks): Marks {
  const m = { ...inherited };
  const tag = el.tagName;
  const s = el.style;
  if (tag === 'B' || tag === 'STRONG' || /^(bold|[6-9]00)$/.test(s?.fontWeight || '')) m.bold = true;
  if (tag === 'I' || tag === 'EM' || s?.fontStyle === 'italic') m.italic = true;
  if (tag === 'U' || /underline/.test(s?.textDecoration || '')) m.underline = true;
  return m;
}

/** Inline content of an element as runs; nested blocks become line breaks */
function collectRuns(node: Node, marks: Marks, out: Run[], images: DocBlock[]) {
  for (const child of Array.from(node.childNodes)) {
    if (child.nodeType === Node.TEXT_NODE) {
      const text = (child.textContent || '').replace(/[\r\n\t ]+/g, ' ');
      if (text) out.push({ text, ...marks });
      continue;
    }
    if (!(child instanceof HTMLElement) || SKIP_TAGS.has(child.tagName)) continue;
    if (child.tagName === 'BR') {
      out.push({ text: '\n', ...marks });
    } else if (child.tagName === 'IMG') {
      const img = imageBlock(child as HTMLImageElement);
      if (img) images.push(img);
    } else {
      if (BLOCK_TAGS.has(child.tagName) && out.length && !out[out.length - 1].text.endsWith('\n')) out.push({ text: '\n' });
      collectRuns(child, marksOf(child, marks), out, images);
    }
  }
}

/** Merge neighbouring runs with the same marks and trim the paragraph's outer whitespace */
function tidyRuns(runs: Run[]): Run[] {
  const merged: Run[] = [];
  for (const r of runs) {
    const last = merged[merged.length - 1];
    if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.underline === !!r.underline) {
      last.text += r.text;
    } else {
      merged.push({ ...r });
    }
  }
  if (merged.length) {
    merged[0].text = merged[0].text.replace(/^[ \n]+/, '');
    const last = merged[merged.length - 1];
    last.text = last.text.replace(/[ \n]+$/, '');
  }
  return merged.filter((r) => r.text);
}

function imageBlock(img: HTMLImageElement): DocBlock | null {
  const src = img.getAttribute('src') || '';
  if (!/^data:image\/(png|jpe?g|gif|webp|bmp)/i.test(src)) return null;
  // 0 = unknown (e.g. pasted); resolveImageSizes fills it in before export
  const width = Number(img.dataset.w) || Number(img.getAttribute('width')) || 0;
  const height = Number(img.dataset.h) || Number(img.getAttribute('height')) || 0;
  return { type: 'image', src, width: width && height ? width : 0, height: width && height ? height : 0 };
}

/** Give every image block its real pixel size when the HTML didn't say */
export async function resolveImageSizes(blocks: DocBlock[]): Promise<DocBlock[]> {
  return Promise.all(
    blocks.map(async (b) => {
      if (b.type !== 'image' || (b.width && b.height)) return b;
      const img = new Image();
      const ok = await new Promise<boolean>((resolve) => {
        img.onload = () => resolve(true);
        img.onerror = () => resolve(false);
        img.src = b.src;
      });
      return ok ? { ...b, width: img.naturalWidth, height: img.naturalHeight } : { ...b, width: 300, height: 200 };
    })
  );
}

function alignOf(el: HTMLElement): Align {
  const a = (el.style?.textAlign || el.getAttribute('align') || '').toLowerCase();
  return a === 'center' || a === 'right' || a === 'justify' ? a : 'left';
}

function styleOf(tag: string): ParagraphStyle {
  if (tag === 'H1') return 'h1';
  if (tag === 'H2') return 'h2';
  if (tag === 'H3' || tag === 'H4' || tag === 'H5' || tag === 'H6') return 'h3';
  return 'p';
}

/** Convert any HTML element tree (editor, paste, AI reply) into blocks */
export function htmlToBlocks(root: Node): DocBlock[] {
  const blocks: DocBlock[] = [];
  let loose: Node[] = [];

  const pushParagraph = (node: Node, style: ParagraphStyle, align: Align, list?: { ordered: boolean }) => {
    const runs: Run[] = [];
    const images: DocBlock[] = [];
    collectRuns(node, node instanceof HTMLElement ? marksOf(node, {}) : {}, runs, images);
    const tidy = tidyRuns(runs);
    if (tidy.length || list || !images.length) blocks.push({ type: 'paragraph', style, align, runs: tidy, list });
    blocks.push(...images);
  };

  const flushLoose = () => {
    if (!loose.length) return;
    const wrapper = document.createElement('p');
    loose.forEach((n) => wrapper.appendChild(n.cloneNode(true)));
    loose = [];
    if ((wrapper.textContent || '').trim() || wrapper.querySelector('img')) pushParagraph(wrapper, 'p', 'left');
  };

  const walk = (container: Node) => {
    for (const child of Array.from(container.childNodes)) {
      if (!(child instanceof HTMLElement) || !BLOCK_TAGS.has(child.tagName)) {
        if (child instanceof HTMLElement && SKIP_TAGS.has(child.tagName)) continue;
        if (child instanceof HTMLElement && child.tagName === 'IMG') {
          flushLoose();
          const img = imageBlock(child as HTMLImageElement);
          if (img) blocks.push(img);
          continue;
        }
        loose.push(child);
        continue;
      }
      flushLoose();
      const tag = child.tagName;
      if (tag === 'HR') {
        blocks.push({ type: 'pagebreak' });
      } else if (tag === 'UL' || tag === 'OL') {
        for (const li of Array.from(child.querySelectorAll(':scope > li'))) {
          // Nested lists are flattened into the same list
          const nested = Array.from(li.querySelectorAll(':scope > ul, :scope > ol'));
          nested.forEach((n) => n.remove());
          pushParagraph(li, 'p', alignOf(li as HTMLElement), { ordered: tag === 'OL' });
          for (const n of nested) {
            const wrapper = document.createElement('div');
            wrapper.appendChild(n);
            walk(wrapper);
          }
        }
      } else if (tag === 'TABLE') {
        const rows: Run[][][] = [];
        for (const tr of Array.from(child.querySelectorAll('tr'))) {
          if (tr.closest('table') !== child) continue;
          const cells = Array.from(tr.children).filter((c) => c.tagName === 'TD' || c.tagName === 'TH');
          rows.push(
            cells.map((cell) => {
              const runs: Run[] = [];
              collectRuns(cell, marksOf(cell as HTMLElement, { bold: cell.tagName === 'TH' }), runs, []);
              return tidyRuns(runs);
            })
          );
        }
        if (rows.length) blocks.push({ type: 'table', rows });
      } else if (child.querySelector(':scope > p, :scope > div, :scope > h1, :scope > h2, :scope > h3, :scope > ul, :scope > ol, :scope > table, :scope > hr')) {
        // A container of blocks (div wrapper, blockquote, section…)
        walk(child);
      } else {
        pushParagraph(child, styleOf(tag), alignOf(child));
      }
    }
    flushLoose();
  };

  // Work on a copy: flattening nested lists moves nodes, and the root may be the live editor
  walk(root.cloneNode(true));
  return blocks;
}

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function runsToHtml(runs: Run[]): string {
  return runs
    .map((r) => {
      let html = escapeHtml(r.text).replace(/\n/g, '<br>');
      if (r.underline) html = `<u>${html}</u>`;
      if (r.italic) html = `<em>${html}</em>`;
      if (r.bold) html = `<strong>${html}</strong>`;
      return html;
    })
    .join('');
}

/** Editor HTML for blocks (the only HTML the editor ever receives) */
export function blocksToHtml(blocks: DocBlock[]): string {
  let html = '';
  let openList: 'ul' | 'ol' | null = null;
  const closeList = () => {
    if (openList) html += `</${openList}>`;
    openList = null;
  };

  for (const b of blocks) {
    if (b.type === 'paragraph' && b.list) {
      const tag = b.list.ordered ? 'ol' : 'ul';
      if (openList !== tag) {
        closeList();
        html += `<${tag}>`;
        openList = tag;
      }
      html += `<li>${runsToHtml(b.runs) || '<br>'}</li>`;
      continue;
    }
    closeList();
    if (b.type === 'paragraph') {
      const align = b.align !== 'left' ? ` style="text-align:${b.align}"` : '';
      html += `<${b.style}${align}>${runsToHtml(b.runs) || '<br>'}</${b.style}>`;
    } else if (b.type === 'table') {
      html += `<table><tbody>${b.rows
        .map((row) => `<tr>${row.map((cell) => `<td>${runsToHtml(cell) || '<br>'}</td>`).join('')}</tr>`)
        .join('')}</tbody></table>`;
    } else if (b.type === 'image') {
      const size = b.width && b.height ? ` data-w="${Math.round(b.width)}" data-h="${Math.round(b.height)}"` : '';
      html += `<p><img src="${escapeHtml(b.src)}"${size} alt=""></p>`;
    } else {
      html += '<hr data-page-break="true">';
    }
  }
  closeList();
  return html || '<p><br></p>';
}

/** Clean any HTML down to what the editor supports */
export function sanitizeHtml(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  return blocksToHtml(htmlToBlocks(doc.body));
}

/** Plain text (paragraphs separated by blank lines) to blocks */
export function textToBlocks(text: string): DocBlock[] {
  return text
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .map((para): DocBlock => ({ type: 'paragraph', style: 'p', align: 'left', runs: para.trim() ? [{ text: para.replace(/^\n+|\n+$/g, '') }] : [] }));
}

/** Plain text of blocks (for AI, word counts and .txt) */
export function blocksToText(blocks: DocBlock[]): string {
  return blocks
    .map((b) => {
      if (b.type === 'paragraph') return (b.list ? (b.list.ordered ? '1. ' : '• ') : '') + b.runs.map((r) => r.text).join('');
      if (b.type === 'table') return b.rows.map((row) => row.map((c) => c.map((r) => r.text).join('')).join('\t')).join('\n');
      return '';
    })
    .filter((t, i, all) => t || all[i - 1])
    .join('\n\n')
    .trim();
}
