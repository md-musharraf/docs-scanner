import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  PenTool,
  CalendarDays,
  Type as TypeIcon,
  ChevronLeft,
  ChevronRight,
  Trash2,
  Copy,
  CheckCircle2,
  RefreshCw,
  Move,
  ImagePlus,
} from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { SignaturePad } from './SignaturePad';
import { renderTextStamp } from '../../lib/stampRender';
import { openPdf } from '../../lib/pdfRenderer';
import type { OpenPdf } from '../../lib/pdfRenderer';
import { stampImagesOnPDF } from '../../lib/pdfCreate';
import { saveDocumentLocally } from '../../lib/storage';
import { generateDocumentThumbnail, fileToDataUrl } from '../../utils/fileUtils';
import { ensurePdfExtension, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useSettings, updateSettings } from '../../core/settings';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface SignPdfToolProps {
  onDocumentSaved?: () => void;
}

interface Placement {
  id: string;
  pageIndex: number;
  dataUrl: string;
  aspect: number; // height / width of the stamp image
  x: number; // fractions of the displayed page
  y: number;
  w: number;
}

interface PageImage {
  dataUrl: string;
  width: number;
  height: number;
}

function loadAspect(dataUrl: string): Promise<number> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img.naturalHeight / Math.max(1, img.naturalWidth));
    img.onerror = () => resolve(0.35);
    img.src = dataUrl;
  });
}

export const SignPdfTool: React.FC<SignPdfToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const settings = useSettings();

  const [file, setFile] = useState<File | null>(null);
  const [buffer, setBuffer] = useState<ArrayBuffer | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [pageIndex, setPageIndex] = useState(0);
  const [pageImages, setPageImages] = useState<Record<number, PageImage>>({});
  // Visible size of every page, so stamps keep their shape on pages not yet viewed
  const [pageSizes, setPageSizes] = useState<{ width: number; height: number }[]>([]);
  const docRef = useRef<OpenPdf | null>(null);
  useEffect(() => () => docRef.current?.close(), []);

  const [signature, setSignature] = useState<string>(settings.signatureDataUrl);
  const [isPadOpen, setIsPadOpen] = useState(false);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [isSaving, setIsSaving] = useState(false);
  const [resultPdf, setResultPdf] = useState<Uint8Array | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  const pageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{
    id: string;
    kind: 'move' | 'resize';
    startX: number;
    startY: number;
    orig: Placement;
    rect: DOMRect;
  } | null>(null);

  const pageAspectOf = useCallback(
    (index: number) => {
      const size = pageSizes[index];
      return size ? size.height / size.width : 1.414;
    },
    [pageSizes]
  );

  // Render the current page on demand and cache it
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || !buffer || pageImages[pageIndex]) return;
    let cancelled = false;
    doc
      .render(pageIndex + 1, 2, 'jpeg')
      .then((p) => {
        if (!cancelled) setPageImages((prev) => ({ ...prev, [pageIndex]: p }));
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error('SignPdf', 'Page render failed', err);
        showToast('Could not display this page', 'error');
      });
    return () => {
      cancelled = true;
    };
  }, [buffer, pageIndex, pageImages, showToast]);

  const closeDoc = () => {
    docRef.current?.close();
    docRef.current = null;
  };

  const handleFileSelected = async (files: File[]) => {
    const selected = files[0];
    if (!selected) return;
    try {
      const buf = await selected.arrayBuffer();
      const doc = await openPdf(buf);
      const sizes = [];
      for (let i = 1; i <= doc.numPages; i++) sizes.push(await doc.pageSize(i));
      closeDoc();
      docRef.current = doc;
      setPageSizes(sizes);
      setFile(selected);
      setBuffer(buf);
      setPageCount(doc.numPages);
      setPageIndex(0);
      setPageImages({});
      setPlacements([]);
      setSelectedId(null);
      if (!signature) setIsPadOpen(true);
    } catch (err) {
      logger.error('SignPdf', 'Failed to open PDF', err);
      showToast('This PDF could not be opened', 'error');
    }
  };

  const addPlacement = async (dataUrl: string, widthFraction: number) => {
    const aspect = await loadAspect(dataUrl);
    const pageAspect = pageAspectOf(pageIndex);
    const w = widthFraction;
    const h = (w * aspect) / pageAspect;
    const placement: Placement = {
      id: `stamp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      pageIndex,
      dataUrl,
      aspect,
      w,
      x: Math.max(0, 0.5 - w / 2),
      y: Math.max(0, Math.min(1 - h, 0.7)),
    };
    setPlacements((prev) => [...prev, placement]);
    setSelectedId(placement.id);
    triggerHaptic(25);
  };

  const handleSignatureDone = (url: string, remember: boolean) => {
    setSignature(url);
    setIsPadOpen(false);
    if (remember) updateSettings({ signatureDataUrl: url });
    if (buffer) addPlacement(url, 0.32);
  };

  const addSignature = () => {
    if (!signature) {
      setIsPadOpen(true);
      return;
    }
    addPlacement(signature, 0.32);
  };

  const addDate = () => {
    const text = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
    const url = renderTextStamp(text, "500 {s}px 'Helvetica Neue', Arial, sans-serif", '#111827');
    if (url) addPlacement(url, 0.22);
  };

  const [textDraft, setTextDraft] = useState<string | null>(null);

  const addImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const img = e.target.files?.[0];
    e.target.value = '';
    if (!img) return;
    try {
      addPlacement(await fileToDataUrl(img), 0.3);
    } catch (err) {
      logger.error('SignPdf', 'Image stamp failed', err);
      showToast('Could not add that image', 'error');
    }
  };

  const addText = () => {
    const text = (textDraft || '').trim();
    setTextDraft(null);
    if (!text) return;
    const url = renderTextStamp(text, "500 {s}px 'Helvetica Neue', Arial, sans-serif", '#111827');
    if (url) addPlacement(url, Math.min(0.6, 0.05 + text.length * 0.022));
  };

  const selected = placements.find((p) => p.id === selectedId) || null;
  const currentPage = pageImages[pageIndex];
  const isRendering = !!buffer && !currentPage;
  const currentSize = pageSizes[pageIndex];

  const updatePlacement = (id: string, patch: Partial<Placement>) => {
    setPlacements((prev) => prev.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  };

  /** Keep a stamp fully on its own page (pages can differ in shape) */
  const clampPlacement = useCallback(
    (p: Placement): Placement => {
      const h = (p.w * p.aspect) / pageAspectOf(p.pageIndex);
      return { ...p, x: Math.min(Math.max(0, p.x), 1 - p.w), y: Math.min(Math.max(0, p.y), Math.max(0, 1 - h)) };
    },
    [pageAspectOf]
  );

  const onPointerDown = (e: React.PointerEvent, placement: Placement, kind: 'move' | 'resize') => {
    e.stopPropagation();
    if (!pageRef.current) return;
    (e.target as Element).setPointerCapture?.(e.pointerId);
    setSelectedId(placement.id);
    dragRef.current = {
      id: placement.id,
      kind,
      startX: e.clientX,
      startY: e.clientY,
      orig: placement,
      rect: pageRef.current.getBoundingClientRect(),
    };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const dx = (e.clientX - drag.startX) / drag.rect.width;
    const dy = (e.clientY - drag.startY) / drag.rect.height;
    if (drag.kind === 'move') {
      updatePlacement(drag.id, clampPlacement({ ...drag.orig, x: drag.orig.x + dx, y: drag.orig.y + dy }));
    } else {
      const w = Math.min(0.95, Math.max(0.05, drag.orig.w + dx));
      updatePlacement(drag.id, clampPlacement({ ...drag.orig, w }));
    }
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const copyToAllPages = () => {
    if (!selected) return;
    // Copies share the original's id root, so copying again (even from a copy) replaces them
    const root = selected.id.replace(/_p\d+$/, '');
    const sameGroup = (p: Placement) => p.id === root || p.id.startsWith(`${root}_p`);
    const copies: Placement[] = [];
    for (let i = 0; i < pageCount; i++) {
      if (i === selected.pageIndex) continue;
      copies.push(clampPlacement({ ...selected, id: `${root}_p${i}`, pageIndex: i }));
    }
    setPlacements((prev) => [...prev.filter((p) => p.id === selected.id || !sameGroup(p)), ...copies]);
    showToast(`Added to all ${pageCount} pages`, 'success');
  };

  const removeSelected = () => {
    if (!selected) return;
    setPlacements((prev) => prev.filter((p) => p.id !== selected.id));
    setSelectedId(null);
  };

  const handleSave = async () => {
    if (!buffer || !file || placements.length === 0) return;
    setIsSaving(true);
    try {
      const bytes = await stampImagesOnPDF(
        buffer,
        placements.map((p) => ({
          pageIndex: p.pageIndex,
          dataUrl: p.dataUrl,
          x: p.x,
          y: p.y,
          width: p.w,
          height: (p.w * p.aspect) / pageAspectOf(p.pageIndex),
        }))
      );
      const name = ensurePdfExtension(`${file.name.replace(/\.pdf$/i, '')}_signed`);
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: 'sign',
        data: bytes,
      });
      onDocumentSaved?.();
      setResultPdf(bytes);
      setIsPreviewOpen(true);
      showToast('Signed PDF saved to Library', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('SignPdf', 'Failed to sign PDF', err);
      showToast('Could not sign this PDF', 'error');
    } finally {
      setIsSaving(false);
    }
  };

  const pagePlacements = placements.filter((p) => p.pageIndex === pageIndex);
  const placedPages = new Set(placements.map((p) => p.pageIndex)).size;

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={PenTool}
        title="Sign PDF"
        subtitle="Draw or type a signature and place it anywhere on the page"
        badge="E-Sign"
        badgeVariant="purple"
      />

      {!file ? (
        <>
          <FileDropzone
            onFilesSelected={handleFileSelected}
            accept="application/pdf"
            title="Select a PDF to sign"
            subtitle="Contracts, forms, letters — everything stays on your device"
          />
          <ol className="grid sm:grid-cols-3 gap-2.5 text-xs text-slate-400">
            {['Choose your PDF', 'Draw or type your signature', 'Drag it into place & save'].map((step, i) => (
              <li key={step} className="flex items-center gap-2.5 bg-slate-900 border border-slate-800 rounded-2xl p-3">
                <span className="w-6 h-6 rounded-full bg-rose-500/15 text-rose-400 font-bold flex items-center justify-center flex-shrink-0">{i + 1}</span>
                {step}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <>
          {/* Stamp toolbar */}
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-2 grid grid-cols-4 gap-2">
            <button type="button" onClick={addSignature} className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-rose-600 text-white text-xs font-bold cursor-pointer touch-press">
              <PenTool className="w-5 h-5" />
              Signature
            </button>
            <button type="button" onClick={addDate} className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold cursor-pointer touch-press">
              <CalendarDays className="w-5 h-5" />
              Date
            </button>
            <button type="button" onClick={() => setTextDraft(settings.defaultAuthor || '')} className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold cursor-pointer touch-press">
              <TypeIcon className="w-5 h-5" />
              Text
            </button>
            <label className="flex flex-col items-center gap-1 py-2.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold cursor-pointer touch-press">
              <input type="file" accept="image/*" className="hidden" onChange={addImage} />
              <ImagePlus className="w-5 h-5" />
              Image
            </label>
          </div>

          {textDraft !== null && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                addText();
              }}
              className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-2xl p-2"
            >
              <input
                type="text"
                autoFocus
                value={textDraft}
                maxLength={60}
                onChange={(e) => setTextDraft(e.target.value)}
                placeholder="Name, initials, title…"
                className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-rose-500 rounded-xl px-3 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
              />
              <ActionButton type="submit" variant="primary" size="sm" disabled={!textDraft.trim()}>
                Add
              </ActionButton>
              <ActionButton type="button" variant="ghost" size="sm" onClick={() => setTextDraft(null)}>
                Cancel
              </ActionButton>
            </form>
          )}

          {signature && (
            <div className="flex items-center justify-between gap-3 px-1">
              <div className="flex items-center gap-2 min-w-0">
                <img src={signature} alt="Your signature" className="h-8 max-w-[120px] object-contain bg-white rounded border border-slate-700 px-1" />
                <span className="text-xs text-slate-400 truncate">Current signature</span>
              </div>
              <button type="button" onClick={() => setIsPadOpen(true)} className="text-xs font-semibold text-rose-400 flex items-center gap-1 cursor-pointer min-h-[32px]">
                <RefreshCw className="w-3.5 h-3.5" /> New signature
              </button>
            </div>
          )}

          {/* Page canvas */}
          <div className="bg-slate-950 border border-slate-800 rounded-3xl p-3 sm:p-5">
            <div
              ref={pageRef}
              className="relative mx-auto bg-white shadow-lg select-none touch-none"
              style={{ maxWidth: 560, aspectRatio: currentSize ? `${currentSize.width} / ${currentSize.height}` : '1 / 1.414' }}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onPointerDown={() => setSelectedId(null)}
            >
              {currentPage ? (
                <img src={currentPage.dataUrl} alt={`Page ${pageIndex + 1}`} className="absolute inset-0 w-full h-full pointer-events-none" draggable={false} />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center">
                  <div className="w-8 h-8 border-2 border-gray-300 border-t-rose-500 rounded-full animate-spin" />
                </div>
              )}

              {pagePlacements.map((p) => {
                const isSel = p.id === selectedId;
                return (
                  <div
                    key={p.id}
                    onPointerDown={(e) => onPointerDown(e, p, 'move')}
                    className={`absolute cursor-move ${isSel ? 'outline-2 outline-dashed outline-rose-500' : 'outline-1 outline-dashed outline-transparent hover:outline-rose-300'}`}
                    style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%`, width: `${p.w * 100}%` }}
                  >
                    <img src={p.dataUrl} alt="" className="w-full h-auto pointer-events-none" draggable={false} />
                    {isSel && (
                      <span
                        onPointerDown={(e) => onPointerDown(e, p, 'resize')}
                        className="absolute -right-3 -bottom-3 w-6 h-6 rounded-full bg-rose-600 border-2 border-white shadow cursor-nwse-resize"
                        aria-label="Resize"
                      />
                    )}
                  </div>
                );
              })}
            </div>

            {/* Page navigation */}
            <div className="flex items-center justify-between mt-3 max-w-[560px] mx-auto">
              <button
                type="button"
                onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                disabled={pageIndex === 0}
                className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 text-slate-200 flex items-center justify-center disabled:opacity-30 cursor-pointer"
                aria-label="Previous page"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
              <span className="text-xs font-semibold text-slate-300">
                Page {pageIndex + 1} of {pageCount}
                {isRendering && ' …'}
              </span>
              <button
                type="button"
                onClick={() => setPageIndex((i) => Math.min(pageCount - 1, i + 1))}
                disabled={pageIndex >= pageCount - 1}
                className="w-10 h-10 rounded-full bg-slate-900 border border-slate-800 text-slate-200 flex items-center justify-center disabled:opacity-30 cursor-pointer"
                aria-label="Next page"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Selected stamp controls */}
          {selected ? (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-3.5 space-y-3">
              <div className="flex items-center justify-between text-xs font-semibold text-slate-400">
                <span>Size</span>
                <span className="text-slate-200">{Math.round(selected.w * 100)}% of page width</span>
              </div>
              <input
                type="range"
                min={5}
                max={90}
                value={Math.round(selected.w * 100)}
                onChange={(e) => updatePlacement(selected.id, clampPlacement({ ...selected, w: Number(e.target.value) / 100 }))}
                className="w-full accent-rose-500"
                aria-label="Stamp size"
              />
              <div className="grid grid-cols-2 gap-2">
                <ActionButton variant="secondary" size="sm" icon={Copy} onClick={copyToAllPages} disabled={pageCount < 2}>
                  Copy to all pages
                </ActionButton>
                <ActionButton variant="danger" size="sm" icon={Trash2} onClick={removeSelected}>
                  Remove
                </ActionButton>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-400 flex items-center gap-2 px-1">
              <Move className="w-4 h-4 flex-shrink-0" />
              Drag a stamp to move it. Tap it to resize, copy or remove.
            </p>
          )}

          <div className="grid grid-cols-[auto_1fr] gap-2.5">
            <ActionButton
              variant="secondary"
              size="lg"
              onClick={() => {
                closeDoc();
                setFile(null);
                setBuffer(null);
                setPlacements([]);
              }}
            >
              Change PDF
            </ActionButton>
            <ActionButton
              variant="primary"
              size="lg"
              icon={CheckCircle2}
              isLoading={isSaving}
              loadingText="Signing…"
              disabled={placements.length === 0}
              onClick={handleSave}
            >
              {placements.length === 0 ? 'Add a signature first' : `Save signed PDF (${placedPages} page${placedPages === 1 ? '' : 's'})`}
            </ActionButton>
          </div>
        </>
      )}

      <SignaturePad isOpen={isPadOpen} onClose={() => setIsPadOpen(false)} onDone={handleSignatureDone} />

      <PdfViewerModal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        pdfData={resultPdf}
        filename={file ? ensurePdfExtension(`${file.name.replace(/\.pdf$/i, '')}_signed`) : 'signed.pdf'}
      />
    </div>
  );
};
