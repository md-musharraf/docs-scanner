import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FilePen,
  Type as TypeIcon,
  Eraser,
  MousePointerClick,
  ChevronLeft,
  ChevronRight,
  Undo2,
  ScanText,
  CheckCircle2,
  Sparkles,
  Bold,
  Minus,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { AiAssistSheet } from '../common/AiAssistSheet';
import { openPdf } from '../../lib/pdfRenderer';
import type { OpenPdf } from '../../lib/pdfRenderer';
import { applyPdfEdits, cssFontFamily, groupTextLines, ocrToLines, sampleColors, toCss } from '../../lib/pdfEdit';
import type { FontFamily, PdfEdit, RGB, TextLine } from '../../lib/pdfEdit';
import { recognizeText, ocrRenderScale, OcrLanguageUnavailableError } from '../../lib/ocr';
import { saveDocumentLocally } from '../../lib/storage';
import { generateDocumentThumbnail } from '../../utils/fileUtils';
import { disposeCanvas } from '../../utils/geometry';
import { ensurePdfExtension, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useSettings } from '../../core/settings';
import { useToast } from '../../hooks/useToast';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { logger } from '../../core/logger';

interface EditPdfToolProps {
  onDocumentSaved?: () => void;
}

type Mode = 'text' | 'add' | 'erase';

interface PageView {
  index: number;
  url: string;
  width: number;
  height: number;
  scale: number;
}

interface SheetState {
  edit: PdfEdit;
  /** Text before editing (for the original line), to skip no-op edits */
  original: string;
  isNew: boolean;
}

const BLACK: RGB = { r: 0.07, g: 0.07, b: 0.09 };
const SWATCHES: RGB[] = [BLACK, { r: 0.35, g: 0.35, b: 0.4 }, { r: 0.1, g: 0.25, b: 0.75 }, { r: 0.75, g: 0.1, b: 0.1 }, { r: 0.05, g: 0.5, b: 0.25 }];
const sameColor = (a: RGB, b: RGB) => Math.abs(a.r - b.r) + Math.abs(a.g - b.g) + Math.abs(a.b - b.b) < 0.06;
const newId = () => `edit_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;

/** Bottom sheet for typing the new text and its style */
const EditTextSheet: React.FC<{
  state: SheetState;
  detectedColor?: RGB;
  onApply: (edit: PdfEdit) => void;
  onErase?: () => void;
  onRemove?: () => void;
  onClose: () => void;
}> = ({ state, detectedColor, onApply, onErase, onRemove, onClose }) => {
  const [edit, setEdit] = useState(state.edit);
  const [aiOpen, setAiOpen] = useState(false);
  useEscapeKey(!aiOpen, onClose);
  const patch = (p: Partial<PdfEdit>) => setEdit((e) => ({ ...e, ...p }));
  const swatches = detectedColor && !SWATCHES.some((s) => sameColor(s, detectedColor)) ? [detectedColor, ...SWATCHES] : SWATCHES;

  return (
    <div className="fixed inset-0 z-[86] bg-black/50 flex items-end sm:items-center justify-center" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label={state.isNew ? 'Edit text' : 'Change text'}
        onClick={(e) => e.stopPropagation()}
        className="theme-panel w-full sm:max-w-md bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl pb-[max(env(safe-area-inset-bottom),16px)] animate-in slide-in-from-bottom-4 fade-in"
      >
        <div className="flex items-center justify-between">
          <h3 className="text-base font-bold text-white">{state.original ? 'Edit text' : 'Add text'}</h3>
          <button type="button" onClick={onClose} aria-label="Close" className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        <textarea
          autoFocus
          value={edit.text}
          onChange={(e) => patch({ text: e.target.value })}
          rows={Math.min(5, Math.max(2, edit.text.split('\n').length))}
          placeholder="Type the text…"
          className="w-full bg-white rounded-xl px-3 py-2.5 text-base focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
          style={{ color: toCss(edit.color), fontFamily: cssFontFamily(edit.family), fontWeight: edit.bold ? 700 : 400 }}
        />
        <div className="flex items-center gap-2 flex-wrap">
          <div className="flex items-center bg-slate-950 border border-slate-800 rounded-xl">
            <button type="button" aria-label="Smaller text" onClick={() => patch({ fontSize: Math.max(5, Math.round((edit.fontSize - 1) * 2) / 2) })} className="w-10 h-10 flex items-center justify-center text-slate-300 cursor-pointer">
              <Minus className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono text-slate-200 w-12 text-center">{edit.fontSize.toFixed(edit.fontSize % 1 ? 1 : 0)} pt</span>
            <button type="button" aria-label="Bigger text" onClick={() => patch({ fontSize: Math.min(96, Math.round((edit.fontSize + 1) * 2) / 2) })} className="w-10 h-10 flex items-center justify-center text-slate-300 cursor-pointer">
              <Plus className="w-4 h-4" />
            </button>
          </div>
          <button
            type="button"
            aria-label="Bold"
            aria-pressed={edit.bold}
            onClick={() => patch({ bold: !edit.bold })}
            className={`w-10 h-10 rounded-xl flex items-center justify-center cursor-pointer border ${edit.bold ? 'bg-blue-600 border-blue-500 text-white' : 'bg-slate-950 border-slate-800 text-slate-300'}`}
          >
            <Bold className="w-4 h-4" />
          </button>
          <select
            value={edit.family}
            onChange={(e) => patch({ family: e.target.value as FontFamily })}
            aria-label="Font"
            className="bg-slate-950 border border-slate-800 text-slate-100 text-sm rounded-xl px-2 h-10"
          >
            <option value="sans">Sans</option>
            <option value="serif">Serif</option>
            <option value="mono">Mono</option>
          </select>
        </div>
        <div className="flex items-center gap-2" role="radiogroup" aria-label="Text colour">
          {swatches.map((c, i) => (
            <button
              key={i}
              type="button"
              role="radio"
              aria-checked={sameColor(c, edit.color)}
              aria-label={i === 0 && detectedColor && c === detectedColor ? 'Original colour' : `Colour ${i + 1}`}
              onClick={() => patch({ color: c })}
              className={`w-8 h-8 rounded-full border-2 cursor-pointer ${sameColor(c, edit.color) ? 'border-blue-400 ring-2 ring-blue-400/40' : 'border-slate-600'}`}
              style={{ background: toCss(c) }}
            />
          ))}
        </div>
        <button
          type="button"
          onClick={() => setAiOpen(true)}
          className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-violet-600/15 border border-violet-500/30 text-violet-300 text-sm font-semibold cursor-pointer min-h-[42px]"
        >
          <Sparkles className="w-4 h-4" /> Improve, fix or translate with AI
        </button>
        <div className="grid grid-cols-2 gap-2.5">
          {onRemove ? (
            <ActionButton variant="danger" icon={Trash2} onClick={onRemove}>
              Undo change
            </ActionButton>
          ) : onErase ? (
            <ActionButton variant="danger" icon={Eraser} onClick={onErase}>
              Erase line
            </ActionButton>
          ) : (
            <ActionButton variant="secondary" onClick={onClose}>
              Cancel
            </ActionButton>
          )}
          <ActionButton variant="primary" icon={CheckCircle2} onClick={() => onApply(edit)} disabled={!edit.text.trim() && !edit.cover}>
            Apply
          </ActionButton>
        </div>
      </div>
      {aiOpen && (
        <AiAssistSheet
          text={edit.text}
          scope="this text"
          replaceOnly
          onApply={(result) => {
            patch({ text: result });
            setAiOpen(false);
          }}
          onClose={() => setAiOpen(false)}
        />
      )}
    </div>
  );
};

export const EditPdfTool: React.FC<EditPdfToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const settings = useSettings();
  const docRef = useRef<OpenPdf | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const pageBoxRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; y: number } | null>(null);
  const eraseRef = useRef<{ x: number; y: number; w: number; h: number } | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [bytes, setBytes] = useState<ArrayBuffer | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [view, setView] = useState<PageView | null>(null);
  const [lines, setLines] = useState<Record<number, TextLine[]>>({});
  const [scanned, setScanned] = useState<Record<number, boolean>>({});
  const [edits, setEdits] = useState<PdfEdit[]>([]);
  const [mode, setMode] = useState<Mode>('text');
  const [sheet, setSheet] = useState<SheetState | null>(null);
  const [detected, setDetected] = useState<RGB | undefined>();
  const [ocr, setOcr] = useState<number | null>(null);
  const [eraseBox, setEraseBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [flatten, setFlatten] = useState(false);
  const [saving, setSaving] = useState(false);
  const [result, setResult] = useState<{ bytes: Uint8Array; name: string } | null>(null);

  useEffect(
    () => () => {
      docRef.current?.close();
      disposeCanvas(canvasRef.current);
    },
    []
  );

  const handleFile = async (files: File[]) => {
    const picked = files[0];
    if (!picked) return;
    try {
      const buf = await picked.arrayBuffer();
      const doc = await openPdf(buf);
      docRef.current?.close();
      docRef.current = doc;
      setFile(picked);
      setBytes(buf);
      setPageCount(doc.numPages);
      setPageIndex(0);
      setLines({});
      setScanned({});
      setEdits([]);
      setView(null);
      setResult(null);
      setMode('text');
    } catch (err) {
      logger.error('EditPdf', 'Open failed', err);
      showToast('Could not open this PDF. It may be damaged.', 'error');
    }
  };

  // Render the page (kept as a canvas for OCR and colour matching) and find its text lines
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !bytes) return;
    let cancelled = false;
    (async () => {
      const size = await doc.pageSize(pageIndex + 1);
      const scale = Math.min(2.5, 2000 / Math.max(size.width, size.height));
      const canvas = await doc.renderCanvas(pageIndex + 1, scale);
      if (cancelled) {
        disposeCanvas(canvas);
        return;
      }
      disposeCanvas(canvasRef.current);
      canvasRef.current = canvas;
      setView({ index: pageIndex, url: canvas.toDataURL('image/jpeg', 0.9), width: size.width, height: size.height, scale });
      if (!(pageIndex in lines)) {
        const found = groupTextLines(await doc.textItems(pageIndex + 1));
        if (cancelled) return;
        setLines((prev) => ({ ...prev, [pageIndex]: found }));
        setScanned((prev) => ({ ...prev, [pageIndex]: found.length === 0 }));
      }
    })().catch((err) => {
      if (cancelled) return;
      logger.error('EditPdf', 'Page render failed', err);
      showToast('Could not display this page', 'error');
    });
    return () => {
      cancelled = true;
    };
    // `lines` is only read to skip work already done
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bytes, pageIndex, showToast]);

  const colorsAt = useCallback(
    (box: { x: number; y: number; w: number; h: number }) => {
      const canvas = canvasRef.current;
      const ctx = canvas?.getContext('2d', { willReadFrequently: true });
      if (!canvas || !ctx || !view) return { bg: { r: 1, g: 1, b: 1 }, fg: BLACK };
      const s = view.scale;
      return sampleColors(ctx, { x: box.x * s, y: box.y * s, w: box.w * s, h: box.h * s });
    },
    [view]
  );

  const detectText = async () => {
    const doc = docRef.current;
    if (!doc || !view) return;
    setOcr(0);
    try {
      // A sharper render than the on-screen one: small print reads far more reliably at 300 dpi
      const scale = ocrRenderScale(view);
      const canvas = await doc.renderCanvas(view.index + 1, scale);
      let res;
      try {
        res = await recognizeText(canvas, settings.ocrLanguages, (p) => setOcr(p));
      } finally {
        disposeCanvas(canvas);
      }
      const found = ocrToLines(res.lines, scale);
      setLines((prev) => ({ ...prev, [view.index]: found }));
      setScanned((prev) => ({ ...prev, [view.index]: false }));
      showToast(found.length ? `Found ${found.length} lines — tap one to edit it` : 'No readable text found on this page', found.length ? 'success' : 'info');
    } catch (err) {
      logger.error('EditPdf', 'OCR failed', err);
      showToast(err instanceof OcrLanguageUnavailableError ? err.message : 'Text detection failed', 'error');
    } finally {
      setOcr(null);
    }
  };

  /** Point on the page (points) from a pointer event */
  const pagePoint = (e: React.PointerEvent) => {
    const rect = pageBoxRef.current!.getBoundingClientRect();
    return { x: ((e.clientX - rect.left) / rect.width) * view!.width, y: ((e.clientY - rect.top) / rect.height) * view!.height };
  };

  const editLine = (line: TextLine, lineKey: string) => {
    triggerHaptic(15);
    const cover = { x: line.x - 1, y: line.top - 1, w: line.width + 2, h: line.height + 2 };
    const { bg, fg } = colorsAt(cover);
    setDetected(fg);
    setSheet({
      original: line.text,
      isNew: true,
      edit: { id: lineKey, pageIndex, cover, bg, text: line.text, x: line.x, baseline: line.baseline, fontSize: Math.round(line.fontSize * 2) / 2, family: line.family, bold: false, color: fg },
    });
  };

  const handlePagePointerDown = (e: React.PointerEvent) => {
    if (!view || e.target !== e.currentTarget) return;
    const p = pagePoint(e);
    if (mode === 'add') {
      setDetected(undefined);
      setSheet({ original: '', isNew: true, edit: { id: newId(), pageIndex, bg: { r: 1, g: 1, b: 1 }, text: '', x: p.x, baseline: p.y + 4, fontSize: 12, family: 'sans', bold: false, color: BLACK } });
    } else if (mode === 'erase') {
      dragRef.current = p;
      try {
        (e.currentTarget as Element).setPointerCapture(e.pointerId);
      } catch {
        // capture is a nicety; dragging still works without it
      }
      setEraseBox({ x: p.x, y: p.y, w: 0, h: 0 });
    }
  };

  const handlePagePointerMove = (e: React.PointerEvent) => {
    const start = dragRef.current;
    if (!start || mode !== 'erase') return;
    const p = pagePoint(e);
    const box = { x: Math.min(start.x, p.x), y: Math.min(start.y, p.y), w: Math.abs(p.x - start.x), h: Math.abs(p.y - start.y) };
    eraseRef.current = box;
    setEraseBox(box);
  };

  const handlePagePointerUp = () => {
    // Read the live box from the ref: state may not have re-rendered since the last move
    const box = eraseRef.current;
    dragRef.current = null;
    eraseRef.current = null;
    setEraseBox(null);
    if (!box || box.w < 3 || box.h < 3) return;
    triggerHaptic(20);
    setEdits((prev) => [...prev, { id: newId(), pageIndex, cover: box, bg: colorsAt(box).bg, text: '', x: box.x, baseline: box.y, fontSize: 12, family: 'sans', bold: false, color: BLACK }]);
  };

  const applySheet = (edit: PdfEdit) => {
    const state = sheet;
    setSheet(null);
    if (!state) return;
    const unchanged = edit.text === state.original && edit.fontSize === state.edit.fontSize && edit.bold === state.edit.bold && edit.family === state.edit.family && sameColor(edit.color, state.edit.color);
    if (state.isNew && unchanged) return;
    if (!edit.text.trim() && !edit.cover) return;
    setEdits((prev) => (prev.some((e) => e.id === edit.id) ? prev.map((e) => (e.id === edit.id ? edit : e)) : [...prev, edit]));
  };

  const handleSave = async () => {
    if (!bytes || !file || !edits.length) return;
    setSaving(true);
    try {
      const { bytes: out, flattened } = await applyPdfEdits(bytes, edits, flatten);
      const name = ensurePdfExtension(`${file.name.replace(/\.pdf$/i, '')}_edited`);
      await saveDocumentLocally({
        name,
        sizeBytes: out.byteLength,
        pageCount,
        thumbnailUrl: await generateDocumentThumbnail(out, ''),
        category: 'tools',
        data: out,
      });
      onDocumentSaved?.();
      setResult({ bytes: out, name });
      const autoFlat = flatten ? 0 : flattened.length;
      showToast(
        autoFlat
          ? `Saved to Library. ${autoFlat === 1 ? '1 page was' : `${autoFlat} pages were`} saved as an image so the old text is fully gone`
          : 'Edited PDF saved to Library',
        'success'
      );
      triggerCelebration();
    } catch (err) {
      logger.error('EditPdf', 'Save failed', err);
      showToast('Could not save the edited PDF', 'error');
    } finally {
      setSaving(false);
    }
  };

  const pageEdits = edits.filter((e) => e.pageIndex === pageIndex);
  const pageLines = lines[pageIndex] ?? [];
  const editedKeys = new Set(edits.map((e) => e.id));
  const W = view?.width ?? 595;
  const H = view?.height ?? 842;
  const pct = (v: number, of: number) => `${(v / of) * 100}%`;
  const editedPages = new Set(edits.map((e) => e.pageIndex)).size;

  return (
    <div className="max-w-4xl mx-auto space-y-4 animate-in fade-in duration-300">
      <ToolHeader icon={FilePen} title="Edit PDF" subtitle="Change or add text, or erase parts — works on scanned PDFs too" badge="Offline + AI" badgeVariant="indigo" />

      {!file ? (
        <>
          <FileDropzone onFilesSelected={handleFile} accept="application/pdf" title="Select a PDF to edit" subtitle="Bills, forms, letters, scanned documents…" />
          <ol className="grid sm:grid-cols-3 gap-2.5 text-xs text-slate-400">
            {['Tap any line to change it', 'Scans: tap “Detect text” first (works offline)', 'Save — the original stays unchanged'].map((step, i) => (
              <li key={step} className="flex items-center gap-2.5 bg-slate-900 border border-slate-800 rounded-2xl p-3">
                <span className="w-6 h-6 rounded-full bg-indigo-500/15 text-indigo-400 font-bold flex items-center justify-center flex-shrink-0">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-1.5 grid grid-cols-3 gap-1.5" role="radiogroup" aria-label="Editing mode">
            {([
              ['text', MousePointerClick, 'Edit text'],
              ['add', TypeIcon, 'Add text'],
              ['erase', Eraser, 'Erase'],
            ] as const).map(([id, Icon, label]) => (
              <button
                key={id}
                type="button"
                role="radio"
                aria-checked={mode === id}
                onClick={() => setMode(id)}
                className={`flex items-center justify-center gap-1.5 py-2.5 rounded-xl text-xs font-bold cursor-pointer min-h-[42px] ${mode === id ? 'bg-indigo-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}
              >
                <Icon className="w-4 h-4" /> {label}
              </button>
            ))}
          </div>

          <p className="text-xs text-slate-400 px-1">
            {mode === 'text' ? 'Tap a line of text to change it.' : mode === 'add' ? 'Tap where the new text should start.' : 'Drag over anything you want to remove.'}
          </p>

          {scanned[pageIndex] && (
            <div className="flex items-center gap-3 bg-amber-500/10 border border-amber-500/30 rounded-2xl p-3">
              <ScanText className="w-5 h-5 text-amber-400 flex-shrink-0" />
              <p className="text-xs text-slate-300 flex-1">This page is a scan or picture. Detect its text on your device to edit it.</p>
              <ActionButton size="sm" variant="amber" isLoading={ocr !== null} loadingText={ocr ? `${Math.round(ocr * 100)}%` : 'Starting…'} onClick={detectText}>
                Detect text
              </ActionButton>
            </div>
          )}

          <div className="bg-slate-950 border border-slate-800 rounded-3xl p-2 sm:p-4">
            <div
              ref={pageBoxRef}
              className={`relative mx-auto bg-white shadow-lg select-none touch-none overflow-hidden ${mode === 'add' ? 'cursor-crosshair' : mode === 'erase' ? 'cursor-cell' : ''}`}
              style={{ maxWidth: 640, aspectRatio: `${W} / ${H}`, containerType: 'inline-size' }}
              onPointerDown={handlePagePointerDown}
              onPointerMove={handlePagePointerMove}
              onPointerUp={handlePagePointerUp}
              onPointerCancel={handlePagePointerUp}
            >
              {view && view.index === pageIndex ? (
                <img src={view.url} alt={`Page ${pageIndex + 1}`} className="absolute inset-0 w-full h-full pointer-events-none" draggable={false} />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-8 h-8 border-2 border-gray-300 border-t-indigo-500 rounded-full animate-spin" />
                </div>
              )}

              {mode === 'text' &&
                pageLines.map((line, i) => {
                  const key = `line_${pageIndex}_${i}`;
                  if (editedKeys.has(key)) return null;
                  return (
                    <button
                      key={key}
                      type="button"
                      aria-label={`Edit: ${line.text}`}
                      onClick={() => editLine(line, key)}
                      className="absolute rounded-[2px] outline outline-1 outline-dashed outline-indigo-400/40 hover:bg-indigo-400/15 active:bg-indigo-400/25 cursor-text"
                      style={{ left: pct(line.x - 1, W), top: pct(line.top - 1, H), width: pct(line.width + 2, W), height: pct(line.height + 2, H) }}
                    />
                  );
                })}

              {pageEdits.map((e) => (
                <div
                  key={e.id}
                  role="button"
                  tabIndex={0}
                  aria-label={e.text ? `Change: ${e.text}` : 'Erased area'}
                  onClick={() => {
                    setDetected(undefined);
                    setSheet({ original: e.text, isNew: false, edit: e });
                  }}
                  onKeyDown={(k) => k.key === 'Enter' && setSheet({ original: e.text, isNew: false, edit: e })}
                  className="absolute inset-0 pointer-events-none"
                >
                  {e.cover && <div className="absolute pointer-events-auto cursor-pointer" style={{ left: pct(e.cover.x, W), top: pct(e.cover.y, H), width: pct(e.cover.w, W), height: pct(e.cover.h, H), background: toCss(e.bg) }} />}
                  {e.text && (
                    <div
                      className="absolute whitespace-pre pointer-events-auto cursor-pointer"
                      style={{
                        left: pct(e.x, W),
                        top: pct(e.baseline - e.fontSize * 0.87, H),
                        fontSize: `${(e.fontSize / W) * 100}cqw`,
                        lineHeight: 1.2,
                        fontFamily: cssFontFamily(e.family),
                        fontWeight: e.bold ? 700 : 400,
                        color: toCss(e.color),
                      }}
                    >
                      {e.text}
                    </div>
                  )}
                </div>
              ))}

              {eraseBox && (
                <div className="absolute border-2 border-dashed border-rose-500 bg-rose-500/10 pointer-events-none" style={{ left: pct(eraseBox.x, W), top: pct(eraseBox.y, H), width: pct(eraseBox.w, W), height: pct(eraseBox.h, H) }} />
              )}
            </div>

            <div className="flex items-center justify-between mt-3 max-w-[640px] mx-auto gap-2">
              <button type="button" onClick={() => setPageIndex((i) => Math.max(0, i - 1))} disabled={pageIndex === 0} aria-label="Previous page" className="w-11 h-11 rounded-full bg-slate-900 border border-slate-800 text-slate-200 flex items-center justify-center disabled:opacity-30 cursor-pointer">
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="text-xs font-semibold text-slate-300">
                Page {pageIndex + 1} of {pageCount}
              </span>
              <button type="button" onClick={() => setPageIndex((i) => Math.min(pageCount - 1, i + 1))} disabled={pageIndex >= pageCount - 1} aria-label="Next page" className="w-11 h-11 rounded-full bg-slate-900 border border-slate-800 text-slate-200 flex items-center justify-center disabled:opacity-30 cursor-pointer">
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </div>

          <label className="flex items-start gap-3 bg-slate-900 border border-slate-800 rounded-2xl p-3 cursor-pointer">
            <input type="checkbox" checked={flatten} onChange={(e) => setFlatten(e.target.checked)} className="w-5 h-5 mt-0.5 accent-indigo-500 flex-shrink-0" />
            <span className="text-xs text-slate-300">
              <span className="block text-sm font-semibold text-white">Remove replaced content permanently</span>
              Recommended for private details (amounts, names). Edited pages are saved as images, so their text can’t be selected afterwards.
            </span>
          </label>

          <div className="grid grid-cols-2 xs:grid-cols-[auto_auto_1fr] gap-2.5 pb-28 md:pb-6">
            <ActionButton
              variant="secondary"
              size="lg"
              onClick={() => {
                docRef.current?.close();
                docRef.current = null;
                setFile(null);
                setBytes(null);
                setEdits([]);
              }}
            >
              Change
            </ActionButton>
            <ActionButton variant="secondary" size="lg" icon={Undo2} aria-label="Undo last change" disabled={!edits.length} onClick={() => setEdits((prev) => prev.slice(0, -1))}>
              Undo
            </ActionButton>
            <ActionButton variant="primary" size="lg" icon={CheckCircle2} isLoading={saving} loadingText="Saving…" disabled={!edits.length} onClick={handleSave} className="col-span-2 xs:col-span-1">
              {edits.length ? `Save (${editedPages} page${editedPages === 1 ? '' : 's'})` : 'No changes yet'}
            </ActionButton>
          </div>
        </>
      )}

      {sheet && (
        <EditTextSheet
          state={sheet}
          detectedColor={detected}
          onApply={applySheet}
          onClose={() => setSheet(null)}
          onErase={sheet.isNew && sheet.edit.cover ? () => applySheet({ ...sheet.edit, text: '' }) : undefined}
          onRemove={
            !sheet.isNew
              ? () => {
                  setEdits((prev) => prev.filter((e) => e.id !== sheet.edit.id));
                  setSheet(null);
                }
              : undefined
          }
        />
      )}

      <PdfViewerModal isOpen={!!result} onClose={() => setResult(null)} pdfData={result?.bytes ?? null} filename={result?.name ?? 'edited.pdf'} />
    </div>
  );
};
