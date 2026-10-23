import React, { useState } from 'react';
import { FileType2, Copy, Download, Share2, ScanText } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { readPdfPages } from '../../lib/docImport';
import { OcrLanguageUnavailableError } from '../../lib/ocr';
import { useSettings } from '../../core/settings';
import { downloadFile } from '../../lib/storage';
import { NativeBridge } from '../../services/nativeBridge';
import { triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

export const PdfToTextTool: React.FC = () => {
  const { showToast } = useToast();
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ message: string; value?: number } | null>(null);
  const [ocrPages, setOcrPages] = useState(0);
  const { ocrLanguages } = useSettings();
  const [withPageMarkers, setWithPageMarkers] = useState(false);
  const [pages, setPages] = useState<{ pageNumber: number; text: string }[]>([]);

  const buildText = (list: typeof pages, markers: boolean) =>
    list
      .map((p) => (markers ? `--- Page ${p.pageNumber} ---\n${p.text}` : p.text))
      .join('\n\n')
      .trim();

  const handleFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setFileName(file.name);
    setText(null);
    setProgress({ message: 'Reading text…' });
    try {
      // Scanned pages have no text layer: they are read on the device with OCR
      const read = await readPdfPages(await file.arrayBuffer(), {
        langs: ocrLanguages,
        onStatus: (message, value) => setProgress({ message, value }),
      });
      const result = read.map((p, i) => ({ pageNumber: i + 1, text: p.text }));
      setOcrPages(read.filter((p) => p.ocr).length);
      setPages(result);
      setText(buildText(result, withPageMarkers));
    } catch (err) {
      logger.error('PdfToText', 'Extraction failed', err);
      showToast(err instanceof OcrLanguageUnavailableError ? err.message : 'Could not read text from this PDF', 'error');
      setFileName('');
    } finally {
      setProgress(null);
    }
  };

  const txtName = `${fileName.replace(/\.pdf$/i, '') || 'document'}.txt`;
  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;

  const copyAll = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      triggerHaptic(20);
      showToast('Text copied to clipboard', 'success');
    } catch {
      showToast('Long-press the text to copy it', 'info');
    }
  };

  const saveTxt = async () => {
    if (!text) return;
    const res = await downloadFile(new Blob([text], { type: 'text/plain' }), txtName, 'text/plain');
    showToast(res.success ? res.message || `Saved ${txtName}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  const shareTxt = async () => {
    if (!text) return;
    const ok = await NativeBridge.shareFile(new Blob([text], { type: 'text/plain' }), txtName, 'Extracted text', 'text/plain');
    if (!ok) copyAll();
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader icon={FileType2} title="PDF to Text" subtitle="Pull out all the text from a PDF to copy, edit or share" badge="Copy & Paste" badgeVariant="cyan" />

      {!fileName && (
        <FileDropzone onFilesSelected={handleFile} accept="application/pdf" title="Select a PDF" subtitle="Works on PDFs made from text — e-bills, letters, forms, e-books" />
      )}

      {progress && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-2">
          <p className="text-sm font-semibold text-white">{progress.message}</p>
          <div className="h-2 rounded-full bg-slate-800 overflow-hidden">
            {progress.value === undefined ? (
              <div className="h-full w-1/3 bg-cyan-500 animate-pulse" />
            ) : (
              <div className="h-full bg-cyan-500 transition-all" style={{ width: `${Math.round(progress.value * 100)}%` }} />
            )}
          </div>
        </div>
      )}

      {text !== null && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{fileName}</p>
              <p className="text-xs text-slate-400">
                {pages.length} page{pages.length === 1 ? '' : 's'} • {words} words
                {ocrPages > 0 && ` • ${ocrPages} scanned page${ocrPages === 1 ? '' : 's'} read with OCR — check names and numbers`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setFileName('');
                setText(null);
              }}
              className="text-xs font-semibold text-slate-400 px-2 py-1.5 rounded-lg hover:bg-slate-800 cursor-pointer flex-shrink-0"
            >
              Change
            </button>
          </div>

          {text ? (
            <>
              <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={withPageMarkers}
                  onChange={(e) => {
                    setWithPageMarkers(e.target.checked);
                    setText(buildText(pages, e.target.checked));
                  }}
                  className="w-4 h-4 accent-cyan-500"
                />
                Show page separators
              </label>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="w-full h-[50vh] bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-2xl p-3.5 text-sm leading-relaxed text-slate-100 focus:outline-none resize-y"
              />
              <div className="grid grid-cols-3 gap-2">
                <ActionButton variant="cyan" size="sm" icon={Copy} onClick={copyAll}>
                  Copy
                </ActionButton>
                <ActionButton variant="secondary" size="sm" icon={Share2} onClick={shareTxt}>
                  Share
                </ActionButton>
                <ActionButton variant="secondary" size="sm" icon={Download} onClick={saveTxt}>
                  Save .txt
                </ActionButton>
              </div>
            </>
          ) : (
            <div className="text-center py-6 space-y-2">
              <ScanText className="w-10 h-10 text-slate-500 mx-auto" />
              <p className="text-sm font-semibold text-white">No text found</p>
              <p className="text-xs text-slate-400 max-w-xs mx-auto">
                No readable text was found, even with OCR. Try a clearer scan, or add the document’s language in Settings → Text recognition.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
