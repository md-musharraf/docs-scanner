import React, { useState } from 'react';
import { ScanSearch, Download, Share2, CheckCircle2 } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { makeSearchablePdf } from '../../lib/docImport';
import { OcrLanguageUnavailableError, labelOf } from '../../lib/ocr';
import { useSettings } from '../../core/settings';
import { saveDocumentLocally, downloadFile, shareDocument } from '../../lib/storage';
import { generateDocumentThumbnail } from '../../utils/fileUtils';
import { ensurePdfExtension, formatFileSize, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface Result {
  bytes: Uint8Array;
  name: string;
  ocrPages: number;
  totalPages: number;
}

/** OCR scanned PDFs into searchable ones: the pages look the same, the text can be found and copied */
export const SearchablePdfTool: React.FC<{ onDocumentSaved?: () => void }> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { ocrLanguages } = useSettings();
  const [progress, setProgress] = useState<{ message: string; value?: number } | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const handleFile = async (files: File[]) => {
    const file = files[0];
    if (!file) return;
    setResult(null);
    setProgress({ message: 'Reading text…' });
    try {
      const source = new Uint8Array(await file.arrayBuffer());
      const out = await makeSearchablePdf(source, {
        langs: ocrLanguages,
        onStatus: (message, value) => setProgress({ message, value }),
      });
      if (!out.ocrPages) {
        showToast('This PDF already has selectable text on every page', 'info');
        return;
      }
      const name = ensurePdfExtension(`${file.name.replace(/\.pdf$/i, '')}_searchable`);
      await saveDocumentLocally({
        name,
        sizeBytes: out.bytes.byteLength,
        pageCount: out.totalPages,
        thumbnailUrl: await generateDocumentThumbnail(out.bytes, ''),
        category: 'convert',
        data: out.bytes,
      });
      onDocumentSaved?.();
      setResult({ ...out, name });
      showToast('Text is now searchable — saved to Library', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('SearchablePdf', 'OCR failed', err);
      showToast(err instanceof OcrLanguageUnavailableError ? err.message : 'Could not make this PDF searchable', 'error');
    } finally {
      setProgress(null);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    const res = await downloadFile(result.bytes, result.name);
    showToast(res.success ? res.message || `Saved ${result.name}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={ScanSearch}
        title="Searchable PDF"
        subtitle="Make scanned pages searchable and copyable — they look exactly the same"
        badge="Offline OCR"
        badgeVariant="cyan"
      />

      {!progress && !result && (
        <>
          <FileDropzone
            onFilesSelected={handleFile}
            accept="application/pdf"
            title="Select a scanned PDF"
            subtitle="Scans, photos saved as PDF, faxes — pages that already have text are kept as they are"
          />
          <p className="text-xs text-slate-400 px-1">
            Languages: {ocrLanguages.map(labelOf).join(', ') || 'English'} — change them in Settings.
          </p>
        </>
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
              {result.ocrPages} of {result.totalPages} page{result.totalPages === 1 ? '' : 's'} recognized — search or copy text in any PDF reader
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
