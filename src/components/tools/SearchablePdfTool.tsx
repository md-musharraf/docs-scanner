import React, { useState } from 'react';
import { ScanSearch, Download, Share2, CheckCircle2, Copy, FileText } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { OcrLanguageChips } from '../common/OcrLanguageChips';
import { makeSearchablePdf, imagesToSearchablePdf, isPdfFile } from '../../lib/docImport';
import { extractPdfText } from '../../lib/pdfText';
import { OcrLanguageUnavailableError } from '../../lib/ocr';
import { useSettings } from '../../core/settings';
import { saveDocumentLocally, downloadFile, shareDocument } from '../../lib/storage';
import { fileToDataUrl, generateDocumentThumbnail } from '../../utils/fileUtils';
import { ensurePdfExtension, formatFileSize, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface Result {
  bytes: Uint8Array;
  name: string;
  ocrPages: number;
  totalPages: number;
  extractedText: string;
  wordCount: number;
}

/** OCR scanned PDFs or photos into searchable PDFs: pages look the same, text can be found and copied */
export const SearchablePdfTool: React.FC<{ onDocumentSaved?: () => void }> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const [langs, setLangs] = useState<string[]>(() => (ocrLanguages.length ? ocrLanguages : ['eng']));
  const [forceOcr, setForceOcr] = useState(false);
  const [preprocess, setPreprocess] = useState(true);
  const [progress, setProgress] = useState<{ message: string; value?: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [showTextPreview, setShowTextPreview] = useState(false);

  const handleFile = async (files: File[]) => {
    if (!files.length) return;
    setResult(null);
    setShowTextPreview(false);
    setProgress({ message: 'Preparing document…' });
    try {
      const pdf = files.find(isPdfFile);
      let out: { bytes: Uint8Array; ocrPages: number; totalPages: number };
      let baseName: string;

      if (pdf) {
        const source = new Uint8Array(await pdf.arrayBuffer());
        out = await makeSearchablePdf(source, {
          langs,
          forceOcr,
          preprocess,
          onStatus: (message, value) => setProgress({ message, value }),
        });
        if (!out.ocrPages) {
          showToast('This PDF already has selectable text on every page — enable "Re-OCR all pages" to replace it', 'info');
          return;
        }
        baseName = pdf.name.replace(/\.pdf$/i, '');
      } else {
        const imgFiles = files.filter((f) => f.type.startsWith('image/'));
        if (!imgFiles.length) {
          showToast('Please select a PDF or JPG/PNG image files', 'error');
          return;
        }
        const urls = await Promise.all(imgFiles.map((f) => fileToDataUrl(f)));
        out = await imagesToSearchablePdf(
          urls.map((dataUrl) => ({ dataUrl })),
          {
            pageSize: 'a4',
            orientation: 'auto',
            margin: 12,
            langs,
            preprocess,
            onStatus: (message, value) => setProgress({ message, value }),
          }
        );
        baseName = imgFiles[0].name.replace(/\.[^.]+$/, '') || 'Scanned_Photos';
      }

      const name = ensurePdfExtension(`${baseName}_searchable`);
      await saveDocumentLocally({
        name,
        sizeBytes: out.bytes.byteLength,
        pageCount: out.totalPages,
        thumbnailUrl: await generateDocumentThumbnail(out.bytes, ''),
        category: 'ocr',
        data: out.bytes,
      });
      onDocumentSaved?.();

      const pagesText = await extractPdfText(out.bytes).catch(() => []);
      const extractedText = pagesText.map((p) => p.text).join('\n\n').trim();
      const wordCount = extractedText ? extractedText.split(/\s+/).filter(Boolean).length : 0;

      setResult({ ...out, name, extractedText, wordCount });
      showToast('Text is now searchable — saved to Library', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('SearchablePdf', 'OCR failed', err);
      showToast(err instanceof OcrLanguageUnavailableError ? err.message : 'Could not make this file searchable', 'error');
    } finally {
      setProgress(null);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    const res = await downloadFile(result.bytes, result.name);
    showToast(res.success ? res.message || `Saved ${result.name}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  const handleCopyText = async () => {
    if (!result?.extractedText) return;
    try {
      await navigator.clipboard.writeText(result.extractedText);
      triggerHaptic(20);
      showToast('Recognized text copied', 'success');
    } catch {
      showToast('Expand preview to copy text manually', 'info');
    }
  };

  const handleSaveTxt = async () => {
    if (!result?.extractedText) return;
    const txtName = result.name.replace(/\.pdf$/i, '.txt');
    const res = await downloadFile(new Blob([result.extractedText], { type: 'text/plain;charset=utf-8' }), txtName, 'text/plain');
    showToast(res.success ? res.message || `Saved ${txtName}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={ScanSearch}
        title="Searchable PDF"
        subtitle="Make scanned PDFs or photos searchable and copyable — pages look exactly the same"
        badge="Offline OCR"
        badgeVariant="cyan"
      />

      {!progress && !result && (
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
            <OcrLanguageChips selected={langs} onChange={setLangs} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={preprocess}
                  onChange={(e) => setPreprocess(e.target.checked)}
                  className="w-4 h-4 accent-cyan-500"
                />
                <span>Enhance scan before OCR</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceOcr}
                  onChange={(e) => setForceOcr(e.target.checked)}
                  className="w-4 h-4 accent-cyan-500"
                />
                <span>Re-OCR all pages (fix bad text)</span>
              </label>
            </div>
          </div>

          <FileDropzone
            onFilesSelected={handleFile}
            accept="application/pdf,.pdf,image/*"
            multiple={true}
            title="Select a scanned PDF or photos"
            subtitle="Scans, faxes, receipts, or multiple JPG/PNG photos — pages with text stay untouched unless re-OCR is on"
          />
        </div>
      )}

      {progress && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-2">
          <div className="flex items-center justify-between text-sm font-semibold text-white">
            <span>{progress.message}</span>
            {progress.value !== undefined && (
              <span className="text-xs font-mono text-cyan-400">{Math.round(progress.value * 100)}%</span>
            )}
          </div>
          <div className="h-2.5 rounded-full bg-slate-800 overflow-hidden">
            {progress.value === undefined ? (
              <div className="h-full w-1/3 bg-cyan-500 animate-pulse" />
            ) : (
              <div className="h-full bg-cyan-500 transition-all" style={{ width: `${Math.max(4, Math.round(progress.value * 100))}%` }} />
            )}
          </div>
        </div>
      )}

      {result && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4 text-center">
          <span className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
            <CheckCircle2 className="w-7 h-7" />
          </span>
          <div>
            <p className="text-base font-bold text-white">Your PDF is searchable</p>
            <p className="text-xs text-slate-400 mt-1 break-all">
              {result.name} • {formatFileSize(result.bytes.byteLength)} • saved in Library
            </p>
            <p className="text-xs text-slate-400 mt-1">
              {result.ocrPages} of {result.totalPages} page{result.totalPages === 1 ? '' : 's'} recognized • {result.wordCount} words indexed
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <ActionButton variant="secondary" icon={Share2} onClick={() => shareDocument(result.bytes, result.name)}>
              Share
            </ActionButton>
            <ActionButton variant="primary" icon={Download} onClick={handleSave}>
              Save to phone
            </ActionButton>
          </div>

          {result.extractedText && (
            <div className="text-left space-y-2 border-t border-slate-800 pt-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowTextPreview((s) => !s)}
                  className="text-xs font-semibold text-cyan-400 flex items-center gap-1 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  {showTextPreview ? 'Hide text preview' : 'Preview recognized text'}
                </button>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCopyText}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copy text
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveTxt}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs font-semibold text-slate-200 flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> .txt
                  </button>
                </div>
              </div>
              {showTextPreview && (
                <textarea
                  readOnly
                  value={result.extractedText}
                  className="w-full h-44 bg-slate-950 border border-slate-800 rounded-2xl p-3 text-xs text-slate-200 focus:outline-none select-text"
                />
              )}
            </div>
          )}

          <button
            type="button"
            onClick={() => {
              triggerHaptic(15);
              setResult(null);
            }}
            className="text-sm font-semibold text-blue-400 cursor-pointer min-h-[40px]"
          >
            Make another PDF searchable
          </button>
        </div>
      )}
    </div>
  );
};
