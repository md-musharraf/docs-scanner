import React, { useState } from 'react';
import { FileType2, Copy, Download, Share2, ScanText, Replace, FilePenLine } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { OcrLanguageChips } from '../common/OcrLanguageChips';
import { readPdfPages } from '../../lib/docImport';
import { OcrLanguageUnavailableError } from '../../lib/ocr';
import { blocksToDocx } from '../../lib/docx';
import { textToBlocks } from '../../lib/richText';
import { useSettings } from '../../core/settings';
import { downloadFile } from '../../lib/storage';
import { NativeBridge } from '../../services/nativeBridge';
import { sanitizeFilename, triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

export const PdfToTextTool: React.FC = () => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const [langs, setLangs] = useState<string[]>(() => (ocrLanguages.length ? ocrLanguages : ['eng']));
  const [forceOcr, setForceOcr] = useState(false);
  const [preprocess, setPreprocess] = useState(true);
  const [fileName, setFileName] = useState('');
  const [text, setText] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ message: string; value?: number } | null>(null);
  const [ocrPages, setOcrPages] = useState(0);
  const [withPageMarkers, setWithPageMarkers] = useState(false);
  const [pages, setPages] = useState<{ pageNumber: number; text: string }[]>([]);

  const [showFindReplace, setShowFindReplace] = useState(false);
  const [findQuery, setFindQuery] = useState('');
  const [replaceQuery, setReplaceQuery] = useState('');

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
        langs,
        forceOcr,
        preprocess,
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

  const baseName = sanitizeFilename(fileName.replace(/\.pdf$/i, '') || 'document', 'document');
  const txtName = `${baseName}.txt`;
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
    const res = await downloadFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), txtName, 'text/plain');
    showToast(res.success ? res.message || `Saved ${txtName}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  const saveDocx = async () => {
    if (!text) return;
    try {
      const blob = await blocksToDocx(textToBlocks(text), baseName);
      const res = await downloadFile(blob, `${baseName}.docx`, DOCX_MIME);
      showToast(res.success ? res.message || `Saved ${baseName}.docx` : 'Could not save Word file', res.success ? 'success' : 'error');
    } catch (err) {
      logger.error('PdfToText', 'DOCX export failed', err);
      showToast('Could not create Word file', 'error');
    }
  };

  const shareTxt = async () => {
    if (!text) return;
    const ok = await NativeBridge.shareFile(new Blob([text], { type: 'text/plain;charset=utf-8' }), txtName, 'Extracted text', 'text/plain');
    if (!ok) copyAll();
  };

  const handleReplaceAll = () => {
    if (!findQuery || !text) return;
    const escaped = findQuery.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(escaped, 'gi');
    const matches = (text.match(regex) || []).length;
    if (!matches) {
      showToast(`No matches for "${findQuery}"`, 'info');
      return;
    }
    setText(text.replace(regex, () => replaceQuery));
    setPages((prev) => prev.map((p) => ({ ...p, text: p.text.replace(regex, () => replaceQuery) })));
    showToast(`Replaced ${matches} match${matches === 1 ? '' : 'es'}`, 'success');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader icon={FileType2} title="PDF to Text" subtitle="Pull out all the text from a PDF to copy, edit or share" badge="OCR Ready" badgeVariant="cyan" />

      {!fileName && (
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
            <OcrLanguageChips selected={langs} onChange={setLangs} />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input type="checkbox" checked={preprocess} onChange={(e) => setPreprocess(e.target.checked)} className="w-4 h-4 accent-cyan-500" />
                <span>Enhance scanned pages for OCR</span>
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-300 bg-slate-950 border border-slate-800 rounded-xl p-2.5 cursor-pointer">
                <input type="checkbox" checked={forceOcr} onChange={(e) => setForceOcr(e.target.checked)} className="w-4 h-4 accent-cyan-500" />
                <span>Force OCR on every page</span>
              </label>
            </div>
          </div>

          <FileDropzone onFilesSelected={handleFile} accept="application/pdf" title="Select a PDF" subtitle="Works on digital PDFs and scanned PDFs (read automatically with offline OCR)" />
        </div>
      )}

      {progress && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-2">
          <div className="flex items-center justify-between text-sm font-semibold text-white">
            <span>{progress.message}</span>
            {progress.value !== undefined && <span className="text-xs font-mono text-cyan-400">{Math.round(progress.value * 100)}%</span>}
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
              <div className="flex flex-wrap items-center justify-between gap-2">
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
                <button
                  type="button"
                  onClick={() => setShowFindReplace((s) => !s)}
                  className={`flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-semibold cursor-pointer ${
                    showFindReplace ? 'bg-cyan-600 text-white' : 'bg-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  <Replace className="w-3.5 h-3.5" /> Find & Replace
                </button>
              </div>

              {showFindReplace && (
                <div className="bg-slate-950 border border-slate-800 rounded-2xl p-2.5 grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-2">
                  <input
                    type="text"
                    value={findQuery}
                    onChange={(e) => setFindQuery(e.target.value)}
                    placeholder="Find…"
                    className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <input
                    type="text"
                    value={replaceQuery}
                    onChange={(e) => setReplaceQuery(e.target.value)}
                    placeholder="Replace with…"
                    className="bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-slate-100 focus:outline-none focus:border-cyan-500"
                  />
                  <button
                    type="button"
                    onClick={handleReplaceAll}
                    className="px-3 py-1.5 rounded-xl bg-cyan-600 text-white text-xs font-bold cursor-pointer"
                  >
                    Replace all
                  </button>
                </div>
              )}

              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                className="w-full h-[48vh] bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-2xl p-3.5 text-sm leading-relaxed text-slate-100 focus:outline-none resize-y select-text"
              />
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                <ActionButton variant="cyan" size="sm" icon={Copy} onClick={copyAll}>
                  Copy
                </ActionButton>
                <ActionButton variant="secondary" size="sm" icon={Share2} onClick={shareTxt}>
                  Share
                </ActionButton>
                <ActionButton variant="secondary" size="sm" icon={Download} onClick={saveTxt}>
                  Save .txt
                </ActionButton>
                <ActionButton variant="primary" size="sm" icon={FilePenLine} onClick={saveDocx}>
                  Save .docx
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
