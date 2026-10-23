import JSZip from 'jszip';
import type { Align, DocBlock, ParagraphStyle, Run } from './richText';
import { ensureJpegOrPngDataUrl } from './pdfEngine';

/**
 * Word (.docx) import/export for the editor's block model. Covers what people actually edit
 * on a phone: headings, paragraphs, bold/italic/underline, alignment, bullet & numbered lists,
 * tables, images and page breaks. Fancier layout (columns, text boxes, comments) is dropped
 * on import.
 */

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const kids = (el: Element, name?: string) =>
  Array.from(el.children).filter((c) => !name || c.localName === name);
const kid = (el: Element | null | undefined, name: string) => (el ? kids(el, name)[0] : undefined);
const wAttr = (el: Element | undefined, name: string) => el?.getAttributeNS(W_NS, name) ?? el?.getAttribute(`w:${name}`) ?? null;
/** <w:b/> is on; <w:b w:val="0|false|none"/> is off */
const isOn = (el: Element | undefined) => !!el && !['0', 'false', 'none'].includes(wAttr(el, 'val') || '');

async function readXml(zip: JSZip, path: string): Promise<Document | null> {
  const file = zip.file(path);
  return file ? new DOMParser().parseFromString(await file.async('string'), 'application/xml') : null;
}

const MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

export async function docxToBlocks(bytes: ArrayBuffer | Uint8Array): Promise<DocBlock[]> {
  const zip = await JSZip.loadAsync(bytes);
  const doc = await readXml(zip, 'word/document.xml');
  if (!doc || doc.getElementsByTagName('parsererror').length) throw new Error('Not a Word document');

  // Relationship id -> media path, for images
  const rels = new Map<string, string>();
  const relsDoc = await readXml(zip, 'word/_rels/document.xml.rels');
  for (const rel of Array.from(relsDoc?.getElementsByTagName('Relationship') ?? [])) {
    rels.set(rel.getAttribute('Id') || '', rel.getAttribute('Target') || '');
  }

  // Style id -> heading level ("Heading1", or a localized id whose name is "heading 1")
  const headingOf = new Map<string, ParagraphStyle>();
  const stylesDoc = await readXml(zip, 'word/styles.xml');
  for (const st of Array.from(stylesDoc?.getElementsByTagNameNS(W_NS, 'style') ?? [])) {
    const id = wAttr(st, 'styleId') || '';
    const name = (wAttr(kid(st, 'name'), 'val') || id).toLowerCase().replace(/\s+/g, '');
    if (name === 'title' || name === 'heading1') headingOf.set(id, 'h1');
    else if (name === 'subtitle' || name === 'heading2') headingOf.set(id, 'h2');
    else if (/^heading[3-9]$/.test(name)) headingOf.set(id, 'h3');
  }

  // List id -> ordered?  (numId -> abstractNum -> level 0 numFmt)
  const ordered = new Map<string, boolean>();
  const numDoc = await readXml(zip, 'word/numbering.xml');
  if (numDoc) {
    const abstractOrdered = new Map<string, boolean>();
    for (const an of Array.from(numDoc.getElementsByTagNameNS(W_NS, 'abstractNum'))) {
      const lvl0 = kids(an, 'lvl').find((l) => wAttr(l, 'ilvl') === '0') || kids(an, 'lvl')[0];
      abstractOrdered.set(wAttr(an, 'abstractNumId') || '', (wAttr(kid(lvl0, 'numFmt'), 'val') || 'bullet') !== 'bullet');
    }
    for (const num of Array.from(numDoc.getElementsByTagNameNS(W_NS, 'num'))) {
      ordered.set(wAttr(num, 'numId') || '', abstractOrdered.get(wAttr(kid(num, 'abstractNumId'), 'val') || '') ?? false);
    }
  }

  const images = new Map<string, Promise<string>>();
  const imageFor = (rId: string) => {
    if (!images.has(rId)) {
      const target = (rels.get(rId) || '').replace(/^\//, '');
      const path = target.startsWith('word/') ? target : `word/${target}`;
      const file = zip.file(path);
      const mime = MIME[path.split('.').pop()?.toLowerCase() || ''];
      images.set(rId, file && mime ? file.async('base64').then((b64) => `data:${mime};base64,${b64}`) : Promise.resolve(''));
    }
    return images.get(rId)!;
  };

  const blocks: DocBlock[] = [];

  /** Runs of a paragraph (or table cell paragraph); images and page breaks are collected separately */
  const readRuns = async (p: Element, extras: DocBlock[], breaks: { page: boolean }): Promise<Run[]> => {
    const runs: Run[] = [];
    const visit = async (el: Element) => {
      for (const node of kids(el)) {
        const name = node.localName;
        if (name === 'r') {
          const rPr = kid(node, 'rPr');
          const marks = {
            bold: isOn(kid(rPr, 'b')) || undefined,
            italic: isOn(kid(rPr, 'i')) || undefined,
            underline: (!!kid(rPr, 'u') && wAttr(kid(rPr, 'u'), 'val') !== 'none') || undefined,
          };
          for (const part of kids(node)) {
            const pn = part.localName;
            if (pn === 't') runs.push({ text: part.textContent || '', ...marks });
            else if (pn === 'tab') runs.push({ text: '\t', ...marks });
            else if (pn === 'br' || pn === 'cr') {
              if (wAttr(part, 'type') === 'page') breaks.page = true;
              else runs.push({ text: '\n', ...marks });
            } else if (pn === 'drawing' || pn === 'pict') {
              const blip = part.getElementsByTagNameNS('*', 'blip')[0] || part.getElementsByTagNameNS('*', 'imagedata')[0];
              const rId = blip?.getAttributeNS(R_NS, 'embed') || blip?.getAttributeNS(R_NS, 'id') || '';
              const extent = part.getElementsByTagNameNS('*', 'extent')[0];
              const src = rId ? await imageFor(rId) : '';
              if (src) {
                // EMU -> CSS px (914400 EMU per inch, 96 px per inch)
                const cx = Number(extent?.getAttribute('cx')) / 9525 || 300;
                const cy = Number(extent?.getAttribute('cy')) / 9525 || 200;
                extras.push({ type: 'image', src, width: cx, height: cy });
              }
            }
          }
        } else if (name === 'hyperlink' || name === 'ins' || name === 'smartTag' || name === 'fldSimple' || name === 'sdt' || name === 'sdtContent') {
          await visit(node);
        }
        // w:del (tracked deletions), bookmarks and proofing marks are skipped
      }
    };
    await visit(p);
    // Word splits text into many runs; join neighbours that look the same
    const merged: Run[] = [];
    for (const r of runs) {
      const last = merged[merged.length - 1];
      if (last && !!last.bold === !!r.bold && !!last.italic === !!r.italic && !!last.underline === !!r.underline) last.text += r.text;
      else if (r.text) merged.push({ ...r });
    }
    return merged;
  };

  const readParagraph = async (p: Element) => {
    const pPr = kid(p, 'pPr');
    const styleId = wAttr(kid(pPr, 'pStyle'), 'val') || '';
    const jc = wAttr(kid(pPr, 'jc'), 'val') || '';
    const align: Align = jc === 'center' ? 'center' : jc === 'right' || jc === 'end' ? 'right' : jc === 'both' || jc === 'distribute' ? 'justify' : 'left';
    const numPr = kid(pPr, 'numPr');
    const numId = wAttr(kid(numPr, 'numId'), 'val');
    const list = numId && numId !== '0' ? { ordered: ordered.get(numId) ?? false } : undefined;
    if (isOn(kid(pPr, 'pageBreakBefore'))) blocks.push({ type: 'pagebreak' });

    const extras: DocBlock[] = [];
    const breaks = { page: false };
    const runs = await readRuns(p, extras, breaks);
    // A paragraph holding only an image or a page break is not an empty line of its own
    if (runs.length || list || (!extras.length && !breaks.page)) {
      blocks.push({ type: 'paragraph', style: headingOf.get(styleId) ?? 'p', align, runs, list });
    }
    blocks.push(...extras);
    if (breaks.page) blocks.push({ type: 'pagebreak' });
  };

  const readTable = async (tbl: Element) => {
    const rows: Run[][][] = [];
    for (const tr of kids(tbl, 'tr')) {
      const row: Run[][] = [];
      for (const tc of kids(tr, 'tc')) {
        const cell: Run[] = [];
        for (const p of kids(tc, 'p')) {
          if (cell.length) cell.push({ text: '\n' });
          cell.push(...(await readRuns(p, [], { page: false })));
        }
        row.push(cell);
      }
      rows.push(row);
    }
    if (rows.length) blocks.push({ type: 'table', rows });
  };

  const readBody = async (container: Element) => {
    for (const el of kids(container)) {
      if (el.localName === 'p') await readParagraph(el);
      else if (el.localName === 'tbl') await readTable(el);
      else if (el.localName === 'sdt') await readBody(kid(el, 'sdtContent') || el);
    }
  };

  const body = doc.getElementsByTagNameNS(W_NS, 'body')[0];
  if (!body) throw new Error('Not a Word document');
  await readBody(body);
  return blocks;
}

/* ---------------------------------- export ---------------------------------- */

const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
    // Characters XML 1.0 forbids
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');

function runsXml(runs: Run[]): string {
  return runs
    .map((r) => {
      const rPr = `${r.bold ? '<w:b/><w:bCs/>' : ''}${r.italic ? '<w:i/><w:iCs/>' : ''}${r.underline ? '<w:u w:val="single"/>' : ''}`;
      const parts = r.text.split(/(\n|\t)/).map((part) =>
        part === '\n' ? '<w:br/>' : part === '\t' ? '<w:tab/>' : part ? `<w:t xml:space="preserve">${xmlEscape(part)}</w:t>` : ''
      );
      return `<w:r>${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}${parts.join('')}</w:r>`;
    })
    .join('');
}

const JC: Record<Align, string> = { left: '', center: 'center', right: 'right', justify: 'both' };
const STYLE_ID: Record<ParagraphStyle, string> = { p: '', h1: 'Heading1', h2: 'Heading2', h3: 'Heading3' };

function dataUrlParts(src: string): { ext: string; bytes: Uint8Array } | null {
  const m = /^data:image\/(png|jpe?g|gif|bmp);base64,(.*)$/i.exec(src);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { ext: m[1].toLowerCase() === 'jpg' ? 'jpeg' : m[1].toLowerCase(), bytes };
}

/** Build a .docx file (A4, 2.54 cm margins) from editor blocks */
export async function blocksToDocx(blocks: DocBlock[], title = ''): Promise<Blob> {
  const zip = new JSZip();
  const media: { id: string; path: string }[] = [];
  let listCount = 0;
  let prevList: { ordered: boolean } | undefined;
  const nums: string[] = [];
  const CONTENT_WIDTH_EMU = 5731510; // A4 width minus margins

  const body: string[] = [];
  for (const b of blocks) {
    if (b.type === 'paragraph') {
      let numPr = '';
      if (b.list) {
        // Each separate list gets its own numbering instance so numbered lists restart at 1
        if (!prevList || prevList.ordered !== b.list.ordered) {
          listCount++;
          nums.push(`<w:num w:numId="${listCount}"><w:abstractNumId w:val="${b.list.ordered ? 1 : 0}"/></w:num>`);
        }
        numPr = `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${listCount}"/></w:numPr>`;
      }
      prevList = b.list;
      const style = STYLE_ID[b.style] ? `<w:pStyle w:val="${STYLE_ID[b.style]}"/>` : b.list ? '<w:pStyle w:val="ListParagraph"/>' : '';
      const jc = JC[b.align] ? `<w:jc w:val="${JC[b.align]}"/>` : '';
      const pPr = style + numPr + jc;
      body.push(`<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${runsXml(b.runs)}</w:p>`);
      continue;
    }
    prevList = undefined;
    if (b.type === 'pagebreak') {
      body.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
    } else if (b.type === 'table') {
      const cols = Math.max(1, ...b.rows.map((r) => r.length));
      const colW = Math.floor(9026 / cols);
      const border = (side: string) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="999999"/>`;
      body.push(
        `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/></w:tblPr>` +
          `<w:tblGrid>${`<w:gridCol w:w="${colW}"/>`.repeat(cols)}</w:tblGrid>` +
          b.rows
            .map((row) => {
              const cells = [...row, ...Array(cols - row.length).fill([])] as Run[][];
              return `<w:tr>${cells.map((cell) => `<w:tc><w:tcPr><w:tcW w:w="${colW}" w:type="dxa"/></w:tcPr><w:p>${runsXml(cell)}</w:p></w:tc>`).join('')}</w:tr>`;
            })
            .join('') +
          '</w:tbl>'
      );
    } else if (b.type === 'image') {
      // Word can't embed WebP and similar; convert those to JPEG first
      const parts = dataUrlParts(dataUrlParts(b.src) ? b.src : await ensureJpegOrPngDataUrl(b.src));
      if (!parts) continue;
      const n = media.length + 1;
      const id = `rIdImg${n}`;
      const path = `media/image${n}.${parts.ext === 'jpeg' ? 'jpg' : parts.ext}`;
      zip.file(`word/${path}`, parts.bytes);
      media.push({ id, path });
      let cx = Math.round(b.width * 9525);
      let cy = Math.round(b.height * 9525);
      if (cx > CONTENT_WIDTH_EMU) {
        cy = Math.round((cy * CONTENT_WIDTH_EMU) / cx);
        cx = CONTENT_WIDTH_EMU;
      }
      body.push(
        `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${n}" name="Picture ${n}"/>` +
          '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
          `<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${n}" name="image${n}"/><pic:cNvPicPr/></pic:nvPicPr>` +
          `<pic:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>` +
          `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>` +
          '</a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>'
      );
    }
  }

  const sectPr = '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr>';
  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:document xmlns:w="${W_NS}" xmlns:r="${R_NS}" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">` +
      `<w:body>${body.join('')}${sectPr}</w:body></w:document>`
  );

  const heading = (id: string, name: string, size: number) =>
    `<w:style w:type="paragraph" w:styleId="${id}"><w:name w:val="${name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/>` +
    `<w:pPr><w:keepNext/><w:spacing w:before="240" w:after="120"/><w:outlineLvl w:val="${Number(id.slice(-1)) - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr></w:style>`;
  zip.file(
    'word/styles.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:styles xmlns:w="${W_NS}"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Mangal"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault>` +
      '<w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' +
      heading('Heading1', 'heading 1', 40) +
      heading('Heading2', 'heading 2', 32) +
      heading('Heading3', 'heading 3', 26) +
      '<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="720"/><w:spacing w:after="60"/></w:pPr></w:style>' +
      '</w:styles>'
  );

  const level = (fmt: string, text: string, font = '') =>
    `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr>${font}</w:lvl>`;
  zip.file(
    'word/numbering.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      `<w:numbering xmlns:w="${W_NS}">` +
      `<w:abstractNum w:abstractNumId="0">${level('bullet', '•', '<w:rPr><w:rFonts w:ascii="Symbol" w:hAnsi="Symbol" w:hint="default"/></w:rPr>').replace('•', '')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="1">${level('decimal', '%1.')}</w:abstractNum>` +
      `${nums.join('')}</w:numbering>`
  );

  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
      media.map((m) => `<Relationship Id="${m.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${m.path}"/>`).join('') +
      '</Relationships>'
  );

  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '</Relationships>'
  );

  const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  zip.file(
    'docProps/core.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">' +
      `<dc:title>${xmlEscape(title)}</dc:title><dc:creator>DocuCraft PDF</dc:creator>` +
      `<dcterms:created xsi:type="dcterms:W3CDTF">${now}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${now}</dcterms:modified>` +
      '</cp:coreProperties>'
  );

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Default Extension="png" ContentType="image/png"/><Default Extension="jpg" ContentType="image/jpeg"/>' +
      '<Default Extension="gif" ContentType="image/gif"/><Default Extension="bmp" ContentType="image/bmp"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '</Types>'
  );

  return zip.generateAsync({ type: 'blob', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
}
