import React, { useRef, useState } from 'react';
import {
  ScanText,
  Camera,
  Copy,
  Download,
  Share2,
  FileText,
  ScanSearch,
  RotateCw,
  Trash2,
  Crop,
  ArrowUp,
  ArrowDown,
  Replace,
  FilePenLine,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ListChecks,
  AlignLeft,
} from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { OcrLanguageChips } from '../common/OcrLanguageChips';
import { CropModal } from '../scanner/CropModal';
import { PdfViewerModal } from '../common/PdfViewerModal';
import {
  recognizeText,
  computeOcrStats,
  OCR_PSM_MODES,
  OcrLanguageUnavailableError,
  ocrRenderScale,
} from '../../lib/ocr';
import type { OcrLine, OcrPsmMode } from '../../lib/ocr';
import { imagesToSearchablePdf, makeSearchablePdf, isPdfFile } from '../../lib/docImport';
import { openPdf } from '../../lib/pdfRenderer';
import { blocksToDocx } from '../../lib/docx';
import { textToBlocks } from '../../lib/richText';
import { saveDocumentLocally, downloadFile } from '../../lib/storage';
import { NativeBridge } from '../../services/nativeBridge';
import { fileToDataUrl, generateDocumentThumbnail } from '../../utils/fileUtils';
import { rotateImageCanvas, disposeCanvas } from '../../utils/geometry';
import { loadImageElement } from '../../lib/imageFilters';
import {
  ensurePdfExtension,
  moveArrayItem,
  sanitizeFilename,
  triggerCelebration,
  triggerHaptic,
} from '../../utils/formatters';
import { useSettings } from '../../core/settings';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface OcrSourceItem {
  id: string;
  name: string;
  dataUrl: string;
  originalDataUrl: string;
}

interface PageOcrResult {
  label: string;
  text: string;
  lines: OcrLine[];
  avgConfidence: number;
  lowConfidenceCount: number;
}

interface OcrScannerToolProps {
  onDocumentSaved?: () => void;
}

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const confidenceBadge = (score: number) => {
  if (score >= 85) return { label: `${score}% High`, cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' };
  if (score >= 65) return { label: `${score}% Medium`, cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' };
  return { label: `${score}% Low`, cls: 'bg-red-500/15 text-red-400 border-red-500/30' };
};

export const OcrScannerTool: React.FC<OcrScannerToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const [langs, setLangs] = useState<string[]>(() => (ocrLanguages.length ? ocrLanguages : ['eng']));
  const [psm, setPsm] = useState<OcrPsmMode>('auto');
  const [preprocess, setPreprocess] = useState(true);
  const [sources, setSources] = useState<OcrSourceItem[]>([]);
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [pdfBytes, setPdfBytes] = useState<Uint8Array | null>(null);

  const [progress, setProgress] = useState<{ message: string; value: number } | null>(null);
  const [pagesResult, setPagesResult] = useState<PageOcrResult[]>([]);
  const [combinedText, setCombinedText] = useState('');
  const [withPageSeparators, setWithPageSeparators] = useState(true);
  const [viewMode, setViewMode] = useState<'text' | 'lines'>('text');

  // Find & Replace
  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');
  const [matchCase, setMatchCase] = useState(false);

  // Crop modal for photos
  const [cropIndex, setCropIndex] = useState<number | null>(null);

  // Export PDF preview
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [exportedPdf, setExportedPdf] = useState<{ bytes: Uint8Array; name: string } | null>(null);

  const composeText = (pages: PageOcrResult[], separators: boolean) =>
    pages
      .map((p) => (separators && pages.length > 1 ? `--- ${p.label} ---\n${p.text}` : p.text))
      .join('\n\n')
      .trim();

  const handleFilesSelected = async (files: File[]) => {
    const pdf = files.find(isPdfFile);
    if (pdf) {
      try {
        const bytes = new Uint8Array(await pdf.arrayBuffer());
        setPdfFile(pdf);
        setPdfBytes(bytes);
        setSources([]);
        setPagesResult([]);
        setCombinedText('');
        showToast(`Loaded PDF: ${pdf.name}`, 'success');
      } catch (err) {
        logger.error('OcrScanner', 'Could not read PDF', err);
        showToast('Could not read this PDF file', 'error');
      }
      return;
    }

    const images = files.filter((f) => f.type.startsWith('image/'));
    if (!images.length) {
      showToast('Select JPG/PNG photos or a PDF file', 'error');
      return;
    }

    const loaded: OcrSourceItem[] = [];
    let skipped = 0;
    for (const img of images) {
      try {
        const dataUrl = await fileToDataUrl(img);
        await loadImageElement(dataUrl);
        loaded.push({
          id: `ocr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: img.name || `Image_${loaded.length + 1}`,
          dataUrl,
          originalDataUrl: dataUrl,
        });
      } catch {
        skipped++;
      }
    }
    if (skipped) showToast(`Skipped ${skipped} unreadable file${skipped > 1 ? 's' : ''}`, 'error');
    if (loaded.length) {
      setPdfFile(null);
      setPdfBytes(null);
      setSources((prev) => [...prev, ...loaded]);
      setPagesResult([]);
      setCombinedText('');
      showToast(`Added ${loaded.length} image${loaded.length > 1 ? 's' : ''}`, 'success');
    }
  };

  const handleRotate = async (id: string) => {
    triggerHaptic(20);
    const target = sources.find((s) => s.id === id);
    if (!target) return;
    try {
      const img = await loadImageElement(target.dataUrl);
      const canvas = rotateImageCanvas(img, 90);
      const url = canvas.toDataURL('image/jpeg', 0.94);
      disposeCanvas(canvas);
      setSources((prev) => prev.map((s) => (s.id === id ? { ...s, dataUrl: url } : s)));
    } catch (err) {
      logger.error('OcrScanner', 'Rotate failed', err);
    }
  };

  const handleRunOcr = async () => {
    if (!sources.length && !pdfBytes) return;
    setPagesResult([]);
    setCombinedText('');
    setProgress({ message: 'Starting offline OCR engine…', value: 0 });

    try {
      const results: PageOcrResult[] = [];

      if (pdfBytes && pdfFile) {
        const doc = await openPdf(pdfBytes);
        try {
          for (let pageNo = 1; pageNo <= doc.numPages; pageNo++) {
            const label = `Page ${pageNo}`;
            setProgress({
              message: `Recognizing ${label} of ${doc.numPages}…`,
              value: (pageNo - 1) / doc.numPages,
            });
            const canvas = await doc.renderCanvas(pageNo, ocrRenderScale(await doc.pageSize(pageNo)));
            try {
              const res = await recognizeText(canvas, langs, {
                psm,
                preprocess,
                onProgress: (p) =>
                  setProgress({
                    message: `Recognizing ${label} of ${doc.numPages}…`,
                    value: (pageNo - 1 + p) / doc.numPages,
                  }),
              });
              const stats = computeOcrStats(res.lines);
              results.push({
                label,
                text: res.text,
                lines: res.lines,
                avgConfidence: stats.avgConfidence,
                lowConfidenceCount: stats.lowConfidenceCount,
              });
            } finally {
              disposeCanvas(canvas);
            }
          }
        } finally {
          doc.close();
        }
      } else {
        for (let i = 0; i < sources.length; i++) {
          const item = sources[i];
          const label = `Image ${i + 1}`;
          setProgress({
            message: `Recognizing ${label} of ${sources.length}…`,
            value: i / sources.length,
          });
          const res = await recognizeText(item.dataUrl, langs, {
            psm,
            preprocess,
            onProgress: (p) =>
              setProgress({
                message: `Recognizing ${label} of ${sources.length}…`,
                value: (i + p) / sources.length,
              }),
          });
          const stats = computeOcrStats(res.lines);
          results.push({
            label,
            text: res.text,
            lines: res.lines,
            avgConfidence: stats.avgConfidence,
            lowConfidenceCount: stats.lowConfidenceCount,
          });
        }
      }

      setPagesResult(results);
      const composed = composeText(results, withPageSeparators);
      setCombinedText(composed);
      if (composed) {
        showToast('Text extracted successfully!', 'success');
        triggerCelebration(45);
      } else {
        showToast('No readable text detected — try enabling Enhance or switching layout mode', 'info');
      }
    } catch (err) {
      logger.error('OcrScanner', 'OCR failed', err);
      showToast(
        err instanceof OcrLanguageUnavailableError ? err.message : 'OCR failed — please try a clearer image',
        'error'
      );
    } finally {
      setProgress(null);
    }
  };

  const handleLineEdit = (pageIdx: number, lineIdx: number, newText: string) => {
    setPagesResult((prev) => {
      const next = prev.map((p, pi) => {
        if (pi !== pageIdx) return p;
        const lines = p.lines.map((l, li) => (li === lineIdx ? { ...l, text: newText } : l));
        return { ...p, lines, text: lines.map((l) => l.text).join('\n').trim() };
      });
      setCombinedText(composeText(next, withPageSeparators));
      return next;
    });
  };

  const handleReplaceAll = () => {
    if (!findQuery) return;
    triggerHaptic(20);
    const flags = matchCase ? 'g' : 'gi';
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, flags);
    const count = (combinedText.match(regex) || []).length;
    if (!count) {
      showToast(`No matches found for "${findQuery}"`, 'info');
      return;
    }
    setCombinedText((t) => t.replace(regex, () => replaceQuery));
    setPagesResult((prev) =>
      prev.map((p) => {
        const lines = p.lines.map((l) => ({ ...l, text: l.text.replace(regex, () => replaceQuery) }));
        return { ...p, text: p.text.replace(regex, () => replaceQuery), lines };
      })
    );
    showToast(`Replaced ${count} match${count === 1 ? '' : 'es'}`, 'success');
  };

  const baseName = sanitizeFilename(
    (pdfFile?.name || sources[0]?.name || 'ocr_scan').replace(/\.[^.]+$/, ''),
    'ocr_scan'
  );

  const copyAll = async () => {
    if (!combinedText) return;
    try {
      await navigator.clipboard.writeText(combinedText);
      triggerHaptic(20);
      showToast('Copied text to clipboard', 'success');
    } catch {
      showToast('Long-press the text area to copy', 'info');
    }
  };

  const saveTxt = async () => {
    if (!combinedText) return;
    const blob = new Blob([combinedText], { type: 'text/plain;charset=utf-8' });
    const res = await downloadFile(blob, `${baseName}_ocr.txt`, 'text/plain');
    showToast(res.success ? res.message || `Saved ${baseName}_ocr.txt` : 'Could not save file', res.success ? 'success' : 'error');
  };

  const shareTxt = async () => {
    if (!combinedText) return;
    const blob = new Blob([combinedText], { type: 'text/plain;charset=utf-8' });
    const ok = await NativeBridge.shareFile(blob, `${baseName}_ocr.txt`, 'OCR Text', 'text/plain');
    if (!ok) copyAll();
  };

  const saveDocx = async () => {
    if (!combinedText) return;
    try {
      const blocks = textToBlocks(combinedText);
      const blob = await blocksToDocx(blocks, baseName);
      const res = await downloadFile(blob, `${baseName}_ocr.docx`, DOCX_MIME);
      showToast(res.success ? res.message || `Saved ${baseName}_ocr.docx` : 'Could not save Word file', res.success ? 'success' : 'error');
    } catch (err) {
      logger.error('OcrScanner', 'DOCX export failed', err);
      showToast('Could not create Word document', 'error');
    }
  };

  const exportSearchablePdf = async () => {
    if (!sources.length && !pdfBytes) return;
    setIsExportingPdf(true);
    setProgress({ message: 'Building searchable PDF…', value: 0 });
    try {
      let bytes: Uint8Array;
      let totalPages: number;
      if (pdfBytes) {
        const res = await makeSearchablePdf(pdfBytes, {
          langs,
          forceOcr: true,
          psm,
          preprocess,
          onStatus: (message, v) => setProgress({ message, value: v ?? 0 }),
        });
        bytes = res.bytes;
        totalPages = res.totalPages;
      } else {
        const res = await imagesToSearchablePdf(
          sources.map((s) => ({ dataUrl: s.dataUrl })),
          {
            pageSize: 'a4',
            orientation: 'auto',
            margin: 12,
            langs,
            psm,
            preprocess,
            onStatus: (message, v) => setProgress({ message, value: v ?? 0 }),
          }
        );
        bytes = res.bytes;
        totalPages = res.totalPages;
      }
      const name = ensurePdfExtension(`${baseName}_searchable`);
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount: totalPages,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: 'ocr',
        data: bytes,
      });
      onDocumentSaved?.();
      setExportedPdf({ bytes, name });
      showToast('Searchable PDF saved to Library!', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('OcrScanner', 'Searchable PDF export failed', err);
      showToast('Could not build searchable PDF', 'error');
    } finally {
      setIsExportingPdf(false);
      setProgress(null);
    }
  };

  const allLines = pagesResult.flatMap((p) => p.lines);
  const overallStats = computeOcrStats(allLines);
  const badge = confidenceBadge(overallStats.avgConfidence);
  const hasInput = sources.length > 0 || !!pdfBytes;

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={ScanText}
        title="OCR Text Scanner"
        subtitle="Extract editable text from photos, camera shots, or scanned PDFs — 100% offline"
        badge="Offline OCR"
        badgeVariant="cyan"
        actionSlot={
          <>
            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleFilesSelected(Array.from(e.target.files));
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                cameraInputRef.current?.click();
              }}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer min-h-[38px]"
            >
              <Camera className="w-4 h-4" />
              <span>Camera</span>
            </button>
          </>
        }
      />

      {/* File picker */}
      {!pdfFile && (
        <FileDropzone
          onFilesSelected={handleFilesSelected}
          accept="image/*,application/pdf,.pdf"
          multiple={true}
          title={sources.length ? 'Add more photos' : 'Select photos or a scanned PDF'}
          subtitle="JPG, PNG, WebP (multi-page batch supported) or any PDF"
          icon="image"
        />
      )}

      {/* Configuration & Input Queue */}
      {hasInput && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">
                {pdfFile ? pdfFile.name : `${sources.length} image${sources.length === 1 ? '' : 's'} queued`}
              </p>
              <p className="text-xs text-slate-400">
                {pdfFile ? 'All pages will be read with on-device OCR' : 'Rotate, crop, or reorder pages before reading'}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic(15);
                setSources([]);
                setPdfFile(null);
                setPdfBytes(null);
                setPagesResult([]);
                setCombinedText('');
              }}
              className="text-xs font-semibold text-red-400 px-3 py-1.5 rounded-xl hover:bg-red-500/10 cursor-pointer"
            >
              Clear
            </button>
          </div>

          {/* Photo queue strip */}
          {sources.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 max-h-[38vh] overflow-y-auto p-1">
              {sources.map((item, idx) => (
                <div key={item.id} className="bg-slate-950 border border-slate-800 rounded-2xl p-2 space-y-2">
                  <div className="aspect-[3/4] rounded-xl overflow-hidden bg-slate-900 relative">
                    <img src={item.dataUrl} alt={item.name} className="w-full h-full object-contain" />
                    <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-bold text-white">
                      {idx + 1}
                    </span>
                  </div>
                  <div className="flex items-center justify-between">
                    <button type="button" onClick={() => setCropIndex(idx)} title="Crop & Enhance" className="p-1.5 rounded-lg text-slate-400 hover:text-cyan-400 hover:bg-slate-800 cursor-pointer">
                      <Crop className="w-3.5 h-3.5" />
                    </button>
                    <button type="button" onClick={() => handleRotate(item.id)} title="Rotate 90°" className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer">
                      <RotateCw className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => setSources((prev) => moveArrayItem(prev, idx, idx - 1))}
                      title="Move up"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                    >
                      <ArrowUp className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === sources.length - 1}
                      onClick={() => setSources((prev) => moveArrayItem(prev, idx, idx + 1))}
                      title="Move down"
                      className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 disabled:opacity-20 cursor-pointer"
                    >
                      <ArrowDown className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setSources((prev) => prev.filter((s) => s.id !== item.id))}
                      title="Delete"
                      className="p-1.5 rounded-lg text-red-400 hover:bg-red-500/10 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* OCR Settings */}
          <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-3.5 space-y-3.5">
            <OcrLanguageChips selected={langs} onChange={setLangs} disabled={!!progress} />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div className="space-y-1">
                <label htmlFor="ocr-psm" className="text-xs font-semibold text-slate-300">
                  Page Layout Mode
                </label>
                <select
                  id="ocr-psm"
                  value={psm}
                  onChange={(e) => setPsm(e.target.value as OcrPsmMode)}
                  disabled={!!progress}
                  className="w-full bg-slate-900 border border-slate-800 rounded-xl p-2.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500 cursor-pointer"
                >
                  {OCR_PSM_MODES.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} — {m.hint}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer self-end min-h-[42px]">
                <input
                  type="checkbox"
                  checked={preprocess}
                  onChange={(e) => setPreprocess(e.target.checked)}
                  disabled={!!progress}
                  className="w-4 h-4 accent-cyan-500"
                />
                <div className="text-xs">
                  <span className="font-semibold text-slate-200 block">Auto-enhance before OCR</span>
                  <span className="text-[10px] text-slate-400">Upscales small text, fixes dark-mode & low contrast</span>
                </div>
              </label>
            </div>
          </div>

          <ActionButton
            onClick={handleRunOcr}
            isLoading={!!progress && !isExportingPdf}
            loadingText="Recognizing text…"
            disabled={!!progress}
            icon={Sparkles}
            variant="cyan"
            size="lg"
            fullWidth
          >
            {pagesResult.length ? 'Re-Run OCR' : `Extract Text (${pdfFile ? 'PDF' : `${sources.length} image${sources.length === 1 ? '' : 's'}`})`}
          </ActionButton>
        </div>
      )}

      {/* Progress Bar */}
      {progress && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-2">
          <div className="flex items-center justify-between text-xs font-semibold text-white">
            <span>{progress.message}</span>
            <span className="text-cyan-400 font-mono">{Math.round(progress.value * 100)}%</span>
          </div>
          <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-cyan-500 to-blue-500 transition-all duration-150"
              style={{ width: `${Math.max(4, Math.round(progress.value * 100))}%` }}
            />
          </div>
        </div>
      )}

      {/* Results Workspace */}
      {pagesResult.length > 0 && !progress && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-5 space-y-4">
          {/* Stats & confidence */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-xs font-bold px-2.5 py-1 rounded-full border flex items-center gap-1 ${badge.cls}`}>
                {overallStats.avgConfidence >= 65 ? <CheckCircle2 className="w-3.5 h-3.5" /> : <AlertTriangle className="w-3.5 h-3.5" />}
                {badge.label}
              </span>
              <span className="text-xs text-slate-400">
                {pagesResult.length} page{pagesResult.length === 1 ? '' : 's'} • {overallStats.wordCount} words • {overallStats.charCount} chars
              </span>
              {overallStats.lowConfidenceCount > 0 && (
                <span className="text-[11px] font-semibold text-amber-400">
                  {overallStats.lowConfidenceCount} line{overallStats.lowConfidenceCount === 1 ? '' : 's'} to verify
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewMode('text')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  viewMode === 'text' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <AlignLeft className="w-3.5 h-3.5" /> Text
              </button>
              <button
                type="button"
                onClick={() => setViewMode('lines')}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  viewMode === 'lines' ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <ListChecks className="w-3.5 h-3.5" /> Line Review
              </button>
              <button
                type="button"
                onClick={() => setShowFindReplace((s) => !s)}
                className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                  showFindReplace ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                <Replace className="w-3.5 h-3.5" /> Fix
              </button>
            </div>
          </div>

          {/* Find & Replace Bar */}
          {showFindReplace && (
            <div className="bg-slate-950 border border-slate-800 rounded-2xl p-3 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2 items-center">
              <input
                type="text"
                value={findQuery}
                onChange={(e) => setFindQuery(e.target.value)}
                placeholder="Find text…"
                className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <input
                type="text"
                value={replaceQuery}
                onChange={(e) => setReplaceQuery(e.target.value)}
                placeholder="Replace with…"
                className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
              />
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1 text-[11px] text-slate-400 cursor-pointer whitespace-nowrap">
                  <input type="checkbox" checked={matchCase} onChange={(e) => setMatchCase(e.target.checked)} className="accent-cyan-500" />
                  Aa
                </label>
                <button
                  type="button"
                  onClick={handleReplaceAll}
                  className="px-3 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  Replace all
                </button>
              </div>
            </div>
          )}

          {viewMode === 'text' ? (
            <div className="space-y-2">
              {pagesResult.length > 1 && (
                <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={withPageSeparators}
                    onChange={(e) => {
                      setWithPageSeparators(e.target.checked);
                      setCombinedText(composeText(pagesResult, e.target.checked));
                    }}
                    className="w-4 h-4 accent-cyan-500"
                  />
                  Show page separators
                </label>
              )}
              <textarea
                value={combinedText}
                onChange={(e) => setCombinedText(e.target.value)}
                className="w-full h-[46vh] bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-2xl p-3.5 text-sm leading-relaxed text-slate-100 focus:outline-none resize-y select-text"
              />
            </div>
          ) : (
            <div className="space-y-4 max-h-[50vh] overflow-y-auto pr-1">
              {pagesResult.map((page, pi) => (
                <div key={page.label} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-slate-300 px-1">
                    <span>{page.label}</span>
                    <span className="text-slate-400 font-normal">{page.avgConfidence}% avg confidence</span>
                  </div>
                  {page.lines.map((line, li) => {
                    const low = line.confidence < 70;
                    return (
                      <div
                        key={li}
                        className={`flex items-center gap-2 p-2 rounded-xl border ${
                          low ? 'bg-amber-950/25 border-amber-500/40' : 'bg-slate-950 border-slate-800'
                        }`}
                      >
                        <input
                          type="text"
                          value={line.text}
                          onChange={(e) => handleLineEdit(pi, li, e.target.value)}
                          className="flex-1 min-w-0 bg-transparent text-xs sm:text-sm text-slate-100 focus:outline-none select-text"
                        />
                        <span
                          className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${
                            low ? 'bg-amber-500/20 text-amber-300' : 'bg-emerald-500/15 text-emerald-400'
                          }`}
                        >
                          {Math.round(line.confidence)}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}

          {/* Export Actions */}
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
            <ActionButton variant="cyan" size="sm" icon={Copy} onClick={copyAll} disabled={!combinedText}>
              Copy
            </ActionButton>
            <ActionButton variant="secondary" size="sm" icon={Share2} onClick={shareTxt} disabled={!combinedText}>
              Share
            </ActionButton>
            <ActionButton variant="secondary" size="sm" icon={Download} onClick={saveTxt} disabled={!combinedText}>
              Save .txt
            </ActionButton>
            <ActionButton variant="secondary" size="sm" icon={FilePenLine} onClick={saveDocx} disabled={!combinedText}>
              Save .docx
            </ActionButton>
            <ActionButton
              variant="primary"
              size="sm"
              icon={ScanSearch}
              onClick={exportSearchablePdf}
              isLoading={isExportingPdf}
              className="col-span-2 sm:col-span-1"
            >
              Searchable PDF
            </ActionButton>
          </div>
          <p className="text-[11px] text-slate-400 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 text-slate-500" />
            Tip: Always double-check names, amounts, and phone numbers in amber-highlighted lines.
          </p>
        </div>
      )}

      {/* Crop Modal */}
      <CropModal
        isOpen={cropIndex !== null}
        imageSrc={cropIndex !== null ? sources[cropIndex]?.originalDataUrl ?? null : null}
        onClose={() => setCropIndex(null)}
        onApplyCrop={(processedDataUrl, originalDataUrl) => {
          if (cropIndex === null) return;
          setSources((prev) =>
            prev.map((s, i) => (i === cropIndex ? { ...s, dataUrl: processedDataUrl, originalDataUrl } : s))
          );
          setCropIndex(null);
          showToast('Image updated', 'success');
        }}
      />

      {/* Exported PDF preview */}
      {exportedPdf && (
        <PdfViewerModal
          isOpen={true}
          onClose={() => setExportedPdf(null)}
          pdfData={exportedPdf.bytes}
          filename={exportedPdf.name}
        />
      )}
    </div>
  );
};
