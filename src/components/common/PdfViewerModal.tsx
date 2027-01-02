import React, { useEffect, useState, useCallback, useRef } from 'react';
import {
  X,
  Download,
  ZoomIn,
  ZoomOut,
  ChevronLeft,
  ChevronRight,
  Share2,
  Printer,
  Maximize,
  Minimize,
  RotateCw,
  Moon,
  Sun,
  LayoutGrid,
  BookOpen,
  Search,
  ScanText,
  Copy,
} from 'lucide-react';
import { openPdf } from '../../lib/pdfRenderer';
import type { OpenPdf } from '../../lib/pdfRenderer';
import { extractPdfText, searchPdfPages } from '../../lib/pdfText';
import type { PageText, PdfSearchMatch } from '../../lib/pdfText';
import { recognizeText, ocrRenderScale } from '../../lib/ocr';
import { useSettings } from '../../core/settings';
import { disposeCanvas } from '../../utils/geometry';
import type { RenderedPage } from '../../core/types';
import { downloadFile, shareDocument } from '../../lib/storage';
import { triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface PdfViewerModalProps {
  pdfData: Uint8Array | null;
  filename: string;
  isOpen: boolean;
  onClose: () => void;
}

type ReadingMode = 'normal' | 'dark' | 'sepia';

/** Zoom 1 = the whole page fits the screen */
const MAX_ZOOM = 4;
const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(1, Math.round(z * 100) / 100));
/** Largest canvas side we render; keeps memory sane on phones at high zoom */
const MAX_RENDER_PX = 4096;

interface ShownPage {
  url: string;
  pageNumber: number;
  rotation: number;
  /** CSS width it was rendered for, at `zoom` */
  cssWidth: number;
  zoom: number;
}

const touchDistance = (t: React.TouchList) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);

/** Stable key per document, so opening another file starts the viewer with fresh state */
const docKeys = new WeakMap<Uint8Array, number>();
let lastDocKey = 0;
function keyFor(data: Uint8Array): number {
  let key = docKeys.get(data);
  if (key === undefined) {
    key = ++lastDocKey;
    docKeys.set(data, key);
  }
  return key;
}

export const PdfViewerModal: React.FC<PdfViewerModalProps> = ({ pdfData, filename, isOpen, onClose }) =>
  isOpen && pdfData ? <ViewerContent key={keyFor(pdfData)} pdfData={pdfData} filename={filename} onClose={onClose} /> : null;

const ViewerContent: React.FC<{ pdfData: Uint8Array; filename: string; onClose: () => void }> = ({
  pdfData,
  filename,
  onClose,
}) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const modalRef = useRef<HTMLDivElement>(null);
  const viewportRef = useRef<HTMLDivElement>(null);
  const docRef = useRef<OpenPdf | null>(null);
  const renderIdRef = useRef(0);

  const [totalPages, setTotalPages] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  // What's typed in the page box; null shows the current page
  const [pageDraft, setPageDraft] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotationAngle, setRotationAngle] = useState(0);
  const [shown, setShown] = useState<ShownPage | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  // Re-fit the page when the screen size changes (rotation, split screen)
  const [fitKey, setFitKey] = useState(0);

  // Live pinch feedback before the sharper re-render lands
  const [pinchScale, setPinchScale] = useState(1);
  const pinchRef = useRef<{ dist: number } | null>(null);
  const swipeRef = useRef<{ x: number; y: number; t: number } | null>(null);

  // Advanced Reading & Navigation States
  const [readingMode, setReadingMode] = useState<ReadingMode>('normal');
  const [showThumbnails, setShowThumbnails] = useState(false);
  const [thumbnails, setThumbnails] = useState<RenderedPage[]>([]);
  const [loadingThumbnails, setLoadingThumbnails] = useState(false);

  // In-Reader Search & Quick Page Text/OCR
  const [showSearch, setShowSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [indexedPages, setIndexedPages] = useState<PageText[] | null>(null);
  const [searchMatches, setSearchMatches] = useState<PdfSearchMatch[]>([]);
  const [activeMatchIdx, setActiveMatchIdx] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const [pageTextSheet, setPageTextSheet] = useState<{ page: number; text: string; ocr: boolean } | null>(null);
  const [isReadingPageText, setIsReadingPageText] = useState(false);

  // Parse the document once; every page turn renders from this handle
  useEffect(() => {
    let cancelled = false;
    let opened: OpenPdf | null = null;
    const renders = renderIdRef;

    openPdf(pdfData)
      .then((doc) => {
        if (cancelled) {
          doc.close();
          return;
        }
        opened = doc;
        docRef.current = doc;
        setTotalPages(doc.numPages);
      })
      .catch((err) => {
        if (cancelled) return;
        logger.error('PdfViewer', 'Error loading PDF document', err);
        showToast(
          (err as Error)?.name === 'PasswordException'
            ? 'This PDF is password-protected — use Unlock PDF to view it'
            : 'Could not load PDF document',
          'error'
        );
      });

    return () => {
      cancelled = true;
      renders.current++; // drop renders still in flight
      opened?.close();
    };
  }, [pdfData, showToast]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const onResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setFitKey((k) => k + 1), 150);
    };
    window.addEventListener('resize', onResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', onResize);
    };
  }, []);

  // Render the current page sized to the screen (sharp on high-DPI phones). Only the newest
  // request may update the view, so fast taps never leave a stale page on screen.
  useEffect(() => {
    const doc = docRef.current;
    if (!doc || totalPages === 0) return;
    const id = ++renderIdRef.current;
    setIsLoading(true);

    (async () => {
      const size = await doc.pageSize(currentPage);
      const sideways = rotationAngle % 180 !== 0;
      const pageW = sideways ? size.height : size.width;
      const pageH = sideways ? size.width : size.height;
      const box = viewportRef.current;
      const availW = Math.max(160, (box?.clientWidth || window.innerWidth) - 16);
      const availH = Math.max(160, (box?.clientHeight || window.innerHeight) - 16);
      const cssWidth = Math.min(availW, availH * (pageW / pageH)) * zoom;
      const dpr = Math.min(window.devicePixelRatio || 1, 3);
      const scale = Math.min((cssWidth * dpr) / pageW, MAX_RENDER_PX / Math.max(pageW, pageH));
      const rendered = await doc.render(currentPage, scale, 'jpeg', rotationAngle);
      if (id !== renderIdRef.current) return;
      setShown({ url: rendered.dataUrl, pageNumber: currentPage, rotation: rotationAngle, cssWidth, zoom });
    })()
      .catch((err) => {
        if (id !== renderIdRef.current) return;
        logger.error('PdfViewer', 'Error rendering page', err);
        showToast('Error rendering PDF page', 'error');
      })
      .finally(() => {
        if (id === renderIdRef.current) setIsLoading(false);
      });
    // showThumbnails: the drawer narrows the viewer, so re-fit when it opens/closes
  }, [totalPages, currentPage, zoom, rotationAngle, fitKey, showThumbnails, showToast]);

  /** Accepts a page or an updater, so quick repeated taps each move one page */
  const goToPage = useCallback(
    (page: number | ((current: number) => number)) => {
      if (totalPages === 0) return;
      triggerHaptic(20);
      setCurrentPage((current) => Math.max(1, Math.min(totalPages, typeof page === 'function' ? page(current) : page)));
    },
    [totalPages]
  );

  const handlePrevPage = useCallback(() => goToPage((p) => p - 1), [goToPage]);
  const handleNextPage = useCallback(() => goToPage((p) => p + 1), [goToPage]);

  const handlePageInputSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseInt(pageDraft ?? '', 10);
    if (!isNaN(parsed)) goToPage(parsed);
    setPageDraft(null);
  };

  const changeZoom = useCallback((next: number) => {
    triggerHaptic(20);
    setZoom(clampZoom(next));
  }, []);

  const handleZoomIn = useCallback(() => changeZoom(zoom + 0.25), [changeZoom, zoom]);
  const handleZoomOut = useCallback(() => changeZoom(zoom - 0.25), [changeZoom, zoom]);

  const toggleReadingMode = () => {
    triggerHaptic(20);
    setReadingMode((prev) => (prev === 'normal' ? 'dark' : prev === 'dark' ? 'sepia' : 'normal'));
  };

  const toggleThumbnails = async () => {
    triggerHaptic(20);
    const nextState = !showThumbnails;
    setShowThumbnails(nextState);

    const doc = docRef.current;
    if (!nextState || !doc || thumbnails.length > 0 || loadingThumbnails) return;
    setLoadingThumbnails(true);
    try {
      // Fill the strip page by page so the first previews appear right away
      for (let i = 1; i <= doc.numPages && docRef.current === doc; i++) {
        const thumb = await doc.render(i, 0.3);
        if (docRef.current === doc) setThumbnails((prev) => [...prev, thumb]);
      }
    } catch (err) {
      if (docRef.current === doc) logger.error('PdfViewer', 'Error rendering thumbnails', err);
    } finally {
      setLoadingThumbnails(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      // Arrow/+/- keys belong to the page box while typing in it
      if ((e.target as HTMLElement | null)?.tagName === 'INPUT') return;
      if (e.key === 'ArrowLeft') handlePrevPage();
      if (e.key === 'ArrowRight') handleNextPage();
      if (e.key === '=' || e.key === '+') handleZoomIn();
      if (e.key === '-' || e.key === '_') handleZoomOut();
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, handlePrevPage, handleNextPage, handleZoomIn, handleZoomOut]);

  // Pinch to zoom, double-tap to zoom, swipe to turn pages (when not zoomed in)
  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 2) {
      pinchRef.current = { dist: touchDistance(e.touches) };
      swipeRef.current = null;
    } else if (e.touches.length === 1 && !pinchRef.current) {
      swipeRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (pinchRef.current && e.touches.length === 2) {
      setPinchScale(clampZoom((zoom * touchDistance(e.touches)) / pinchRef.current.dist) / zoom);
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (pinchRef.current) {
      if (e.touches.length < 2) {
        pinchRef.current = null;
        const next = clampZoom(zoom * pinchScale);
        setPinchScale(1);
        if (next !== zoom) setZoom(next);
      }
      return;
    }
    const start = swipeRef.current;
    swipeRef.current = null;
    if (!start || zoom > 1) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    if (Math.abs(dx) > 60 && Math.abs(dy) < 50 && Date.now() - start.t < 600) {
      if (dx < 0) handleNextPage();
      else handlePrevPage();
    }
  };

  const handleDownload = async () => {
    triggerHaptic(25);
    const saveResult = await downloadFile(pdfData, filename);
    showToast(
      saveResult.success ? saveResult.message || `Saved ${filename}` : 'Could not save the file',
      saveResult.success ? 'success' : 'error'
    );
  };

  const handleShare = async () => {
    triggerHaptic(25);
    const shared = await shareDocument(pdfData, filename);
    if (shared) {
      showToast('Document shared', 'success');
    }
  };

  const handlePrint = () => {
    triggerHaptic(20);
    try {
      const blob = new Blob([pdfData as BlobPart], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const printWindow = window.open(url, '_blank');
      if (printWindow) {
        printWindow.addEventListener('afterprint', () => {
          printWindow.close();
          URL.revokeObjectURL(url);
        });
        setTimeout(() => URL.revokeObjectURL(url), 120000);
      } else {
        const iframe = document.createElement('iframe');
        iframe.style.position = 'fixed';
        iframe.style.right = '0';
        iframe.style.bottom = '0';
        iframe.style.width = '1px';
        iframe.style.height = '1px';
        iframe.style.border = '0';
        iframe.style.opacity = '0.01';
        iframe.src = url;
        document.body.appendChild(iframe);

        const cleanupTimer = setTimeout(() => {
          if (document.body.contains(iframe)) document.body.removeChild(iframe);
          URL.revokeObjectURL(url);
        }, 15000);

        iframe.onload = () => {
          iframe.contentWindow?.focus();
          iframe.contentWindow?.print();
          clearTimeout(cleanupTimer);
          setTimeout(() => {
            if (document.body.contains(iframe)) document.body.removeChild(iframe);
            URL.revokeObjectURL(url);
          }, 60000);
        };
      }
    } catch (err) {
      logger.error('PdfViewer', 'Print error', err);
      showToast('Printing not supported on this device', 'info');
    }
  };

  const toggleFullscreen = () => {
    triggerHaptic(20);
    if (!document.fullscreenElement) {
      modalRef.current?.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  };

  useEffect(() => {
    const handleFsChange = () => setIsFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  const handleRotateView = () => {
    triggerHaptic(20);
    setRotationAngle((prev) => (prev + 90) % 360);
  };

  const handleSearch = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const q = searchQuery.trim();
    if (!q) {
      setSearchMatches([]);
      return;
    }
    setIsSearching(true);
    try {
      let pages = indexedPages;
      if (!pages) {
        pages = await extractPdfText(pdfData);
        setIndexedPages(pages);
      }
      const matches = searchPdfPages(pages, q);
      setSearchMatches(matches);
      setActiveMatchIdx(0);
      if (matches.length) {
        goToPage(matches[0].pageNumber);
      } else {
        const hasAnyText = pages.some((p) => p.text.trim().length > 0);
        showToast(
          hasAnyText ? `No matches found for "${q}"` : 'This PDF is scanned — use Searchable PDF or OCR first',
          'info'
        );
      }
    } catch (err) {
      logger.error('PdfViewer', 'Search failed', err);
      showToast('Search failed on this PDF', 'error');
    } finally {
      setIsSearching(false);
    }
  };

  const stepMatch = (delta: number) => {
    if (!searchMatches.length) return;
    const next = (activeMatchIdx + delta + searchMatches.length) % searchMatches.length;
    setActiveMatchIdx(next);
    goToPage(searchMatches[next].pageNumber);
  };

  const handleReadPageText = async () => {
    const doc = docRef.current;
    if (!doc) return;
    setIsReadingPageText(true);
    triggerHaptic(20);
    try {
      let pages = indexedPages;
      if (!pages) {
        pages = await extractPdfText(pdfData);
        setIndexedPages(pages);
      }
      let text = pages.find((p) => p.pageNumber === currentPage)?.text.trim() ?? '';
      let usedOcr = false;
      if (text.replace(/\s/g, '').length < 15) {
        showToast(`Reading scanned page ${currentPage} with OCR…`, 'info');
        const canvas = await doc.renderCanvas(currentPage, ocrRenderScale(await doc.pageSize(currentPage)));
        try {
          const res = await recognizeText(canvas, ocrLanguages.length ? ocrLanguages : ['eng'], { preprocess: true });
          text = res.text;
          usedOcr = true;
        } finally {
          disposeCanvas(canvas);
        }
      }
      setPageTextSheet({ page: currentPage, text, ocr: usedOcr });
    } catch (err) {
      logger.error('PdfViewer', 'Page text/OCR failed', err);
      showToast('Could not read text from this page', 'error');
    } finally {
      setIsReadingPageText(false);
    }
  };

  // Reading mode filter class / styles
  const readingFilterClass =
    readingMode === 'dark'
      ? 'invert contrast-[0.95] hue-rotate-180 brightness-[0.88]'
      : readingMode === 'sepia'
      ? 'sepia contrast-[1.05] brightness-[0.95]'
      : '';

  // Until the sharp render for a new zoom arrives, stretch the current one to the target size
  const sameView = shown && shown.pageNumber === currentPage && shown.rotation === rotationAngle;
  const displayWidth = shown ? (sameView ? (shown.cssWidth * zoom) / shown.zoom : shown.cssWidth) : 0;
  const isStale = !!shown && !sameView;
  const zoomLabel = `${Math.round(zoom * pinchScale * 100)}%`;

  return (
    <div
      ref={modalRef}
      role="dialog"
      aria-modal="true"
      aria-label={filename}
      className="fixed inset-0 z-50 flex flex-col bg-slate-950/98 backdrop-blur-2xl animate-in fade-in duration-200 h-[100dvh] overflow-hidden"
    >
      {/* Top Action Bar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between px-3 py-2 sm:px-4 sm:py-3 border-b border-slate-800 bg-slate-900/90 pt-[max(env(safe-area-inset-top),10px)] flex-shrink-0">
        <div className="flex items-center justify-between gap-2 min-w-0 sm:flex-1">
          <div className="flex items-center space-x-2 min-w-0 flex-1">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onClose();
              }}
              className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center flex-shrink-0"
              title="Close Preview (Esc)"
              aria-label="Close"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="min-w-0 flex-1">
              <h3
                className="text-xs sm:text-sm font-bold text-white truncate sm:max-w-md"
                title={filename}
              >
                {filename}
              </h3>
              <div className="text-[11px] text-slate-400 truncate">
                {totalPages > 0 ? `${totalPages} ${totalPages === 1 ? 'page' : 'pages'}` : 'Opening…'}
              </div>
            </div>
          </div>

          <div className="flex items-center space-x-1.5 flex-shrink-0 sm:hidden">
            <button
              type="button"
              onClick={handleShare}
              className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center"
              title="Share Document"
              aria-label="Share"
            >
              <Share2 className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={handleDownload}
              aria-label="Save PDF"
              className="flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-blue-600/30 active:scale-95 transition-all cursor-pointer min-h-[40px]"
            >
              <Download className="w-4 h-4" />
              <span>Save</span>
            </button>
          </div>
        </div>

        {/* Top Controls Toolbar */}
        <div className="flex items-center justify-between sm:justify-end gap-1 sm:gap-1.5 flex-shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setShowSearch((s) => !s);
            }}
            className={`p-2 rounded-xl border transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center ${
              showSearch
                ? 'bg-cyan-600 border-cyan-500 text-white shadow-sm'
                : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Search text in PDF"
            aria-label="Search text"
            aria-pressed={showSearch}
          >
            <Search className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleReadPageText}
            disabled={isReadingPageText}
            className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-cyan-400 transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center disabled:opacity-50"
            title="Extract / OCR text from current page"
            aria-label="Read or OCR current page text"
          >
            <ScanText className={`w-4 h-4 ${isReadingPageText ? 'animate-pulse text-cyan-400' : ''}`} />
          </button>

          <button
            type="button"
            onClick={toggleThumbnails}
            className={`p-2 rounded-xl border transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center ${
              showThumbnails
                ? 'bg-blue-600 border-blue-500 text-white shadow-sm'
                : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Page Thumbnails"
            aria-label="Page thumbnails"
            aria-pressed={showThumbnails}
          >
            <LayoutGrid className="w-4 h-4" />
          </button>

          {/* Reading Mode Toggle (Normal / Dark / Sepia) */}
          <button
            type="button"
            onClick={toggleReadingMode}
            className={`p-2 rounded-xl border transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center ${
              readingMode !== 'normal'
                ? 'bg-amber-600/25 border-amber-500 text-amber-300 shadow-sm'
                : 'bg-slate-950/80 border-slate-800 text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title={`Reading Mode: ${readingMode.toUpperCase()}`}
            aria-label={`Reading mode: ${readingMode}`}
          >
            {readingMode === 'dark' ? (
              <Moon className="w-4 h-4 text-purple-400" />
            ) : readingMode === 'sepia' ? (
              <BookOpen className="w-4 h-4 text-amber-400" />
            ) : (
              <Sun className="w-4 h-4 text-slate-300" />
            )}
          </button>

          <button
            type="button"
            onClick={handleRotateView}
            className="p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer min-w-[40px] min-h-[40px] flex items-center justify-center"
            title="Rotate View 90°"
            aria-label="Rotate view"
          >
            <RotateCw className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handlePrint}
            className="hidden xs:flex p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer min-w-[40px] min-h-[40px] items-center justify-center"
            title="Print PDF"
            aria-label="Print"
          >
            <Printer className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={toggleFullscreen}
            className="hidden sm:flex p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer min-w-[40px] min-h-[40px] items-center justify-center"
            title="Toggle Fullscreen"
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? <Minimize className="w-4 h-4" /> : <Maximize className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleShare}
            className="hidden sm:flex p-2 rounded-xl bg-slate-950/80 border border-slate-800 hover:bg-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer min-w-[40px] min-h-[40px] items-center justify-center"
            title="Share Document"
            aria-label="Share"
          >
            <Share2 className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={handleDownload}
            aria-label="Save PDF"
            className="hidden sm:flex items-center space-x-1.5 px-3 py-2 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold shadow-lg shadow-blue-600/30 active:scale-95 transition-all cursor-pointer min-h-[40px]"
          >
            <Download className="w-4 h-4" />
            <span>Save PDF</span>
          </button>
        </div>
      </div>

      {/* Collapsible In-Reader Search Bar */}
      {showSearch && (
        <div className="bg-slate-900 border-b border-slate-800 px-3 py-2 flex flex-wrap items-center gap-2 flex-shrink-0">
          <form onSubmit={handleSearch} className="flex items-center gap-2 flex-1 min-w-[200px]">
            <input
              type="search"
              autoFocus
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find text in PDF…"
              className="flex-1 bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none select-text"
            />
            <button
              type="submit"
              disabled={isSearching || !searchQuery.trim()}
              className="px-3 py-1.5 rounded-xl bg-cyan-600 text-white text-xs font-bold cursor-pointer disabled:opacity-40"
            >
              {isSearching ? '…' : 'Find'}
            </button>
          </form>
          {searchMatches.length > 0 && (
            <div className="flex items-center gap-1.5 text-xs text-slate-300">
              <span className="font-mono">{activeMatchIdx + 1} / {searchMatches.length}</span>
              <button type="button" onClick={() => stepMatch(-1)} aria-label="Previous match" className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer">
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <button type="button" onClick={() => stepMatch(1)} aria-label="Next match" className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 cursor-pointer">
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {searchMatches[activeMatchIdx] && (
            <p className="w-full text-[11px] text-slate-400 truncate">
              Page {searchMatches[activeMatchIdx].pageNumber}: {searchMatches[activeMatchIdx].snippet}
            </p>
          )}
        </div>
      )}

      {/* Main Body with optional Thumbnail Drawer */}
      <div className="flex-1 flex overflow-hidden relative">
        {showThumbnails && (
          <div className="w-40 sm:w-56 bg-slate-900/95 border-r border-slate-800 overflow-y-auto p-3 space-y-3 flex-shrink-0 z-10 animate-in slide-in-from-left duration-200">
            <div className="flex items-center justify-between pb-1 border-b border-slate-800">
              <span className="text-xs font-bold text-slate-300">Pages ({totalPages})</span>
              <button
                type="button"
                onClick={() => setShowThumbnails(false)}
                className="text-slate-400 hover:text-white text-xs p-1"
                aria-label="Close thumbnails"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="space-y-2.5">
              {thumbnails.map((t) => (
                <button
                  key={t.pageNumber}
                  type="button"
                  onClick={() => goToPage(t.pageNumber)}
                  aria-current={currentPage === t.pageNumber ? 'page' : undefined}
                  className={`w-full text-left rounded-xl p-1.5 border transition-all cursor-pointer flex flex-col space-y-1 ${
                    currentPage === t.pageNumber
                      ? 'bg-blue-600/20 border-blue-500 shadow-sm'
                      : 'bg-slate-950 border-slate-800/80 hover:border-slate-700'
                  }`}
                >
                  <div className="aspect-[3/4] bg-white rounded-lg overflow-hidden relative">
                    <img
                      src={t.dataUrl}
                      alt={`Page ${t.pageNumber}`}
                      className={`w-full h-full object-contain ${readingFilterClass}`}
                    />
                  </div>
                  <span
                    className={`text-[10px] text-center font-bold block ${
                      currentPage === t.pageNumber ? 'text-blue-400' : 'text-slate-400'
                    }`}
                  >
                    Page {t.pageNumber}
                  </span>
                </button>
              ))}
              {loadingThumbnails && (
                <div className="py-4 text-center">
                  <div className="w-6 h-6 border-2 border-blue-500/20 border-t-blue-500 rounded-full animate-spin mx-auto"></div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Main Viewer. Children center with m-auto (not justify-center) so a zoomed page can scroll to every edge */}
        <div
          ref={viewportRef}
          className="flex-1 overflow-auto p-2 sm:p-4 flex select-none touch-pan-x touch-pan-y overscroll-contain"
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          onDoubleClick={() => changeZoom(zoom > 1 ? 1 : 2)}
        >
          {shown ? (
            <div
              className={`relative m-auto shadow-2xl rounded-lg overflow-hidden bg-white flex-shrink-0 ${readingFilterClass}`}
              style={{
                width: displayWidth,
                transform: pinchScale !== 1 ? `scale(${pinchScale})` : undefined,
                transformOrigin: 'center',
              }}
            >
              <img
                src={shown.url}
                alt={`Page ${shown.pageNumber}`}
                className={`block w-full h-auto select-none transition-opacity duration-150 ${isStale ? 'opacity-40' : ''}`}
                draggable={false}
              />
            </div>
          ) : (
            <div className="m-auto flex flex-col items-center space-y-3">
              <div className="w-10 h-10 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin"></div>
              <p className="text-xs sm:text-sm text-slate-400 font-medium">Opening document…</p>
            </div>
          )}
          {isLoading && shown && (
            <div className="absolute top-3 right-3 w-6 h-6 border-2 border-blue-500/20 border-t-blue-500 rounded-full animate-spin pointer-events-none" aria-hidden="true" />
          )}
        </div>
      </div>

      {/* Bottom Paging & Zoom Toolbar */}
      <div className="px-2.5 py-2 sm:p-3 border-t border-slate-800 bg-slate-900/95 backdrop-blur-md flex items-center justify-between sm:justify-center gap-1 xs:gap-2 sm:gap-6 pb-[max(env(safe-area-inset-bottom),10px)] flex-shrink-0">
        <button
          type="button"
          onClick={handlePrevPage}
          disabled={currentPage <= 1}
          aria-label="Previous page"
          className="flex items-center justify-center space-x-1 px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-slate-950/80 border border-slate-800 disabled:opacity-30 disabled:cursor-not-allowed hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[40px] min-w-[40px]"
        >
          <ChevronLeft className="w-4 h-4" />
          <span className="hidden sm:inline">Prev</span>
        </button>

        <div className="flex items-center bg-slate-950/80 rounded-xl p-0.5 border border-slate-800">
          <button
            type="button"
            onClick={handleZoomOut}
            disabled={zoom <= 1}
            className="rounded-lg text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
            title="Zoom Out (-)"
            aria-label="Zoom out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => changeZoom(1)}
            className="text-[11px] w-11 text-slate-300 font-mono hover:text-white cursor-pointer min-h-[36px]"
            title="Fit page"
            aria-label={`Zoom ${zoomLabel}, tap to fit page`}
          >
            {zoomLabel}
          </button>
          <button
            type="button"
            onClick={handleZoomIn}
            disabled={zoom >= MAX_ZOOM}
            className="rounded-lg text-slate-300 hover:text-white disabled:opacity-30 cursor-pointer min-w-[36px] min-h-[36px] flex items-center justify-center"
            title="Zoom In (+)"
            aria-label="Zoom in"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
        </div>

        {/* Direct Page Jump Form */}
        <form onSubmit={handlePageInputSubmit} className="flex items-center space-x-1.5">
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max={totalPages || 1}
            value={pageDraft ?? String(currentPage)}
            onChange={(e) => setPageDraft(e.target.value)}
            onBlur={handlePageInputSubmit}
            aria-label="Page number"
            className="w-12 bg-slate-950 border border-slate-800 text-center text-xs sm:text-sm font-bold text-white py-1 rounded-lg focus:outline-none focus:border-blue-500 font-mono min-h-[36px]"
          />
          <span className="text-xs text-slate-400 font-semibold whitespace-nowrap">/ {totalPages || '–'}</span>
        </form>

        <button
          type="button"
          onClick={handleNextPage}
          disabled={currentPage >= totalPages}
          aria-label="Next page"
          className="flex items-center justify-center space-x-1 px-2.5 sm:px-3.5 py-1.5 rounded-xl bg-slate-950/80 border border-slate-800 disabled:opacity-30 disabled:cursor-not-allowed hover:bg-slate-800 text-white text-xs sm:text-sm font-semibold transition-colors cursor-pointer min-h-[40px] min-w-[40px]"
        >
          <span className="hidden sm:inline">Next</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Quick Page Text / OCR Bottom Sheet */}
      {pageTextSheet && (
        <div
          className="fixed inset-0 z-[90] bg-black/60 flex items-end sm:items-center justify-center"
          onClick={() => setPageTextSheet(null)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Text from page ${pageTextSheet.page}`}
            onClick={(e) => e.stopPropagation()}
            className="theme-panel w-full sm:max-w-lg max-h-[80vh] flex flex-col bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl pb-[max(env(safe-area-inset-bottom),16px)]"
          >
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-white">Page {pageTextSheet.page} Text</h4>
                <p className="text-[11px] text-slate-400">
                  {pageTextSheet.ocr ? 'Read via on-device OCR — verify names & numbers' : 'Extracted from PDF text layer'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPageTextSheet(null)}
                aria-label="Close text sheet"
                className="p-2 rounded-full text-slate-400 hover:bg-slate-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <textarea
              readOnly
              value={pageTextSheet.text || 'No readable text found on this page.'}
              className="w-full h-56 bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs sm:text-sm text-slate-100 focus:outline-none select-text"
            />
            {pageTextSheet.text && (
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(pageTextSheet.text);
                      showToast('Page text copied', 'success');
                    } catch {
                      showToast('Long-press the text to copy', 'info');
                    }
                  }}
                  className="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy Text
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
