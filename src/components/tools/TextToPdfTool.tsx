import React, { useEffect, useRef, useState } from 'react';
import { Type, FileUp, FileText, Eraser } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { ActionButton } from '../common/ActionButton';
import { DocNameInput } from '../common/DocNameInput';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { textToPDF } from '../../lib/pdfCreate';
import type { TextToPdfOptions } from '../../lib/pdfCreate';
import { saveDocumentLocally } from '../../lib/storage';
import { generateDocumentThumbnail } from '../../utils/fileUtils';
import { ensurePdfExtension, generateDefaultDocName, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useSettings } from '../../core/settings';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface TextToPdfToolProps {
  onDocumentSaved?: () => void;
}

const DRAFT_KEY = 'docucraft_text_draft';

const MARGINS = { narrow: 36, normal: 56, wide: 80 } as const;
const SPACING = { compact: 1.2, normal: 1.45, relaxed: 1.8 } as const;

function loadDraft(): { title: string; body: string } {
  try {
    const raw = localStorage.getItem(DRAFT_KEY);
    if (raw) return JSON.parse(raw);
  } catch {
    // ignore unavailable storage
  }
  return { title: '', body: '' };
}

const Segmented = <T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { id: T; label: string }[];
  onChange: (v: T) => void;
}) => (
  <div className="space-y-1.5">
    <span className="text-xs font-semibold text-slate-400">{label}</span>
    <div className="grid gap-1 p-1 bg-slate-950 border border-slate-800 rounded-xl" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => {
            triggerHaptic(10);
            onChange(o.id);
          }}
          className={`py-2 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
            value === o.id ? 'bg-teal-600 text-white shadow-sm' : 'text-slate-400 hover:text-slate-200'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  </div>
);

export const TextToPdfTool: React.FC<TextToPdfToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const { defaultAuthor } = useSettings();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [title, setTitle] = useState(() => loadDraft().title);
  const [body, setBody] = useState(() => loadDraft().body);
  const [docName, setDocName] = useState(() => generateDefaultDocName('Notes'));
  const [font, setFont] = useState<TextToPdfOptions['font']>('sans');
  const [fontSize, setFontSize] = useState(12);
  const [pageSize, setPageSize] = useState<TextToPdfOptions['pageSize']>('a4');
  const [margin, setMargin] = useState<keyof typeof MARGINS>('normal');
  const [spacing, setSpacing] = useState<keyof typeof SPACING>('normal');
  const [pageNumbers, setPageNumbers] = useState(true);

  const [isCreating, setIsCreating] = useState(false);
  const [resultPdf, setResultPdf] = useState<Uint8Array | null>(null);
  const [isPreviewOpen, setIsPreviewOpen] = useState(false);

  // Autosave the draft so nothing is lost if the app is closed
  useEffect(() => {
    const t = setTimeout(() => {
      try {
        localStorage.setItem(DRAFT_KEY, JSON.stringify({ title, body }));
      } catch {
        // ignore quota / private mode
      }
    }, 400);
    return () => clearTimeout(t);
  }, [title, body]);

  const words = body.trim() ? body.trim().split(/\s+/).length : 0;

  const handleImportText = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      showToast('Text file is too large (max 5 MB)', 'error');
      return;
    }
    try {
      const text = await file.text();
      setBody(text);
      const base = file.name.replace(/\.[^.]+$/, '');
      if (!title) setTitle(base);
      setDocName(ensurePdfExtension(base));
      showToast(`Imported ${file.name}`, 'success');
    } catch (err) {
      logger.error('TextToPdf', 'Failed to read text file', err);
      showToast('Could not read that file', 'error');
    }
  };

  const handleCreate = async () => {
    if (!body.trim() && !title.trim()) {
      showToast('Write or import some text first', 'error');
      return;
    }
    setIsCreating(true);
    try {
      const { bytes, pageCount, selectableText } = await textToPDF({
        title: title.trim() || undefined,
        body,
        font,
        fontSize,
        pageSize,
        margin: MARGINS[margin],
        lineSpacing: SPACING[spacing],
        pageNumbers,
        author: defaultAuthor || undefined,
      });
      const name = ensurePdfExtension(docName || title || 'Notes', 'Notes');
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: 'convert',
        data: bytes,
      });
      onDocumentSaved?.();
      setResultPdf(bytes);
      setIsPreviewOpen(true);
      showToast(
        selectableText
          ? `PDF created (${pageCount} page${pageCount === 1 ? '' : 's'})`
          : `PDF created — non-Latin text rendered as images`,
        'success'
      );
      triggerCelebration();
    } catch (err) {
      logger.error('TextToPdf', 'Failed to create PDF', err);
      showToast('Could not create the PDF', 'error');
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={Type}
        title="Text to PDF"
        subtitle="Write notes, letters or lists and save them as a clean PDF"
        badge="Any language"
        badgeVariant="emerald"
      />

      <div className="grid lg:grid-cols-[1fr_280px] gap-4">
        {/* Editor */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
          <input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Title (optional)"
            maxLength={120}
            className="w-full bg-transparent border-b border-slate-800 focus:border-teal-500 px-1 py-2 text-lg font-bold text-white placeholder-slate-500 focus:outline-none"
          />
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Start typing your text here…"
            className="w-full min-h-[320px] lg:min-h-[420px] resize-y bg-slate-950 border border-slate-800 focus:border-teal-500 rounded-2xl p-3.5 text-sm leading-relaxed text-slate-100 placeholder-slate-500 focus:outline-none"
            style={{ fontFamily: font === 'serif' ? 'serif' : font === 'mono' ? 'monospace' : 'inherit' }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-slate-400">
              {words} word{words === 1 ? '' : 's'} • {body.length} characters • Draft saved automatically
            </span>
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                accept=".txt,.md,.csv,.log,text/plain"
                className="hidden"
                onChange={handleImportText}
              />
              <ActionButton variant="secondary" size="sm" icon={FileUp} onClick={() => fileInputRef.current?.click()}>
                Import .txt
              </ActionButton>
              <ActionButton
                variant="ghost"
                size="sm"
                icon={Eraser}
                disabled={!body && !title}
                onClick={() => {
                  setTitle('');
                  setBody('');
                }}
              >
                Clear
              </ActionButton>
            </div>
          </div>
        </div>

        {/* Page options */}
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-4 h-fit">
          <h3 className="text-sm font-bold text-white">Page Setup</h3>
          <Segmented
            label="Font"
            value={font}
            onChange={setFont}
            options={[
              { id: 'sans', label: 'Sans' },
              { id: 'serif', label: 'Serif' },
              { id: 'mono', label: 'Mono' },
            ]}
          />
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs font-semibold text-slate-400">
              <span>Font size</span>
              <span className="text-slate-200">{fontSize} pt</span>
            </div>
            <input
              type="range"
              min={9}
              max={20}
              value={fontSize}
              onChange={(e) => setFontSize(Number(e.target.value))}
              className="w-full accent-teal-500"
              aria-label="Font size"
            />
          </div>
          <Segmented
            label="Paper"
            value={pageSize}
            onChange={setPageSize}
            options={[
              { id: 'a4', label: 'A4' },
              { id: 'letter', label: 'Letter' },
            ]}
          />
          <Segmented
            label="Margins"
            value={margin}
            onChange={setMargin}
            options={[
              { id: 'narrow', label: 'Narrow' },
              { id: 'normal', label: 'Normal' },
              { id: 'wide', label: 'Wide' },
            ]}
          />
          <Segmented
            label="Line spacing"
            value={spacing}
            onChange={setSpacing}
            options={[
              { id: 'compact', label: '1.2' },
              { id: 'normal', label: '1.45' },
              { id: 'relaxed', label: '1.8' },
            ]}
          />
          <label className="flex items-center justify-between gap-3 text-sm font-semibold text-slate-200 cursor-pointer">
            Page numbers
            <input
              type="checkbox"
              checked={pageNumbers}
              onChange={(e) => setPageNumbers(e.target.checked)}
              className="w-5 h-5 accent-teal-500"
            />
          </label>
        </div>
      </div>

      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-3">
        <DocNameInput value={docName} onChange={setDocName} label="File name" placeholder="Notes" />
        <ActionButton
          variant="emerald"
          size="lg"
          fullWidth
          icon={FileText}
          isLoading={isCreating}
          loadingText="Creating PDF…"
          onClick={handleCreate}
        >
          Create PDF
        </ActionButton>
      </div>

      <PdfViewerModal
        isOpen={isPreviewOpen}
        onClose={() => setIsPreviewOpen(false)}
        pdfData={resultPdf}
        filename={ensurePdfExtension(docName || 'Notes')}
      />
    </div>
  );
};
