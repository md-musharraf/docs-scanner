import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  FileText,
  FolderOpen,
  FilePlus2,
  Bold,
  Italic,
  Underline,
  Heading1,
  Heading2,
  Pilcrow,
  List,
  ListOrdered,
  AlignLeft,
  AlignCenter,
  AlignRight,
  AlignJustify,
  Undo2,
  Redo2,
  ImagePlus,
  Table,
  SeparatorHorizontal,
  Sparkles,
  Share2,
  FileDown,
  ScanText,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { get, set } from 'idb-keyval';
import { ToolHeader } from '../common/ToolHeader';
import { ActionButton } from '../common/ActionButton';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { PdfViewerModal } from '../common/PdfViewerModal';
import { AiAssistSheet } from '../common/AiAssistSheet';
import { blocksToHtml, htmlToBlocks, sanitizeHtml, textToBlocks } from '../../lib/richText';
import type { DocBlock } from '../../lib/richText';
import { fileToBlocks, isPdfFile } from '../../lib/docImport';
import { OcrLanguageUnavailableError } from '../../lib/ocr';
import { saveDocumentLocally, downloadFile } from '../../lib/storage';
import { NativeBridge } from '../../services/nativeBridge';
import { takeQueuedFiles } from '../../services/incomingFiles';
import { usePdfUnlocker } from '../../hooks/usePdfUnlocker';
import { useSettings } from '../../core/settings';
import { useToast } from '../../hooks/useToast';
import { ensurePdfExtension, sanitizeFilename, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { generateDocumentThumbnail, fileToDataUrl } from '../../utils/fileUtils';
import { logger } from '../../core/logger';

// Not "docucraft_doc_…": that prefix belongs to Library entries
const DRAFT_KEY = 'docucraft_editor_draft';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
export const DOC_EDITOR_ACCEPT = `.docx,${DOCX_MIME},.pdf,application/pdf,image/*,.txt,.md,.csv,text/plain`;

interface DocEditorToolProps {
  onDocumentSaved?: () => void;
}

interface AiRequestState {
  text: string;
  html: boolean;
  scope: string;
  range: Range | null;
}

/** Downscale big photos so documents stay light; returns a data URL and display size */
async function prepareImage(file: File): Promise<{ src: string; w: number; h: number }> {
  const original = await fileToDataUrl(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Unreadable image'));
    img.src = original;
  });
  const max = 1600;
  const scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  let src = original;
  if (scale < 1 || !/^data:image\/(png|jpe?g)/.test(original)) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * scale);
    canvas.height = Math.round(img.naturalHeight * scale);
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    src = canvas.toDataURL('image/jpeg', 0.85);
    canvas.width = 0;
    canvas.height = 0;
  }
  // Display width: natural size up to a page-wide 640 CSS px
  const w = Math.min(640, img.naturalWidth);
  return { src, w, h: Math.round((w * img.naturalHeight) / img.naturalWidth) };
}

const ToolbarButton: React.FC<{ icon: LucideIcon; label: string; onClick: () => void; active?: boolean }> = ({ icon: Icon, label, onClick, active }) => (
  <button
    type="button"
    aria-label={label}
    title={label}
    // Keep the editor's selection and keyboard while tapping the toolbar
    onPointerDown={(e) => e.preventDefault()}
    onMouseDown={(e) => e.preventDefault()}
    onClick={onClick}
    className={`w-10 h-10 flex-shrink-0 rounded-xl flex items-center justify-center cursor-pointer transition-colors ${
      active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800 hover:text-white'
    }`}
  >
    <Icon className="w-[18px] h-[18px]" />
  </button>
);

export const DocEditorTool: React.FC<DocEditorToolProps> = ({ onDocumentSaved }) => {
  const { showToast } = useToast();
  const settings = useSettings();
  const { unlockFiles, promptElement } = usePdfUnlocker();
  const editorRef = useRef<HTMLDivElement>(null);
  const openInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const docNameRef = useRef('Document');

  const [docName, setDocName] = useState('Document');
  const [words, setWords] = useState(0);
  const [isEmpty, setIsEmpty] = useState(true);
  const [busy, setBusy] = useState<{ message: string; progress?: number } | null>(null);
  const [saving, setSaving] = useState<'docx' | 'pdf' | 'share' | null>(null);
  const [formats, setFormats] = useState<Record<string, boolean>>({});
  const [ai, setAi] = useState<AiRequestState | null>(null);
  const [pendingOpen, setPendingOpen] = useState<File | null>(null);
  const [confirmNew, setConfirmNew] = useState(false);
  const [pdfPreview, setPdfPreview] = useState<{ bytes: Uint8Array; name: string } | null>(null);

  const editorEmpty = () => {
    const el = editorRef.current;
    return !el || (!el.innerText.trim() && !el.querySelector('img, table, hr'));
  };

  const updateStats = useCallback(() => {
    const el = editorRef.current;
    if (!el) return;
    const text = el.innerText.trim();
    setWords(text ? text.split(/\s+/).length : 0);
    setIsEmpty(!text && !el.querySelector('img, table, hr'));
  }, []);

  const saveDraftSoon = useCallback(() => {
    clearTimeout(draftTimer.current);
    draftTimer.current = setTimeout(() => {
      const el = editorRef.current;
      if (!el) return;
      set(DRAFT_KEY, { html: el.innerHTML, name: docNameRef.current, savedAt: Date.now() }).catch((err) =>
        logger.warn('DocEditor', 'Draft autosave failed', err)
      );
    }, 600);
  }, []);

  const loadBlocks = useCallback(
    (blocks: DocBlock[]) => {
      const el = editorRef.current;
      if (!el) return;
      el.innerHTML = blocksToHtml(blocks);
      updateStats();
      saveDraftSoon();
    },
    [updateStats, saveDraftSoon]
  );

  const openFile = useCallback(
    async (file: File) => {
      setBusy({ message: 'Opening…' });
      try {
        const [ready] = isPdfFile(file) ? await unlockFiles([file]) : [file];
        if (!ready) return;
        const blocks = await fileToBlocks(ready, settings.ocrLanguages, (message, progress) => setBusy({ message, progress }));
        loadBlocks(blocks.length ? blocks : textToBlocks(''));
        const name = ready.name.replace(/\.[^.]+$/, '') || 'Document';
        docNameRef.current = name;
        setDocName(name);
        showToast(blocks.length ? `Opened ${ready.name}` : 'No text was found in this file', blocks.length ? 'success' : 'info');
      } catch (err) {
        logger.error('DocEditor', 'Open failed', err);
        showToast(err instanceof OcrLanguageUnavailableError ? err.message : 'Could not open this file', 'error');
      } finally {
        setBusy(null);
      }
    },
    [unlockFiles, settings.ocrLanguages, loadBlocks, showToast]
  );

  const requestOpen = (file: File) => {
    if (editorEmpty()) openFile(file);
    else setPendingOpen(file);
  };

  // Restore the autosaved draft, then pick up a file handed over from another app or the Library
  useEffect(() => {
    document.execCommand('defaultParagraphSeparator', false, 'p');
    let cancelled = false;
    (async () => {
      const draft = await get<{ html: string; name: string }>(DRAFT_KEY).catch(() => undefined);
      if (cancelled) return;
      if (draft?.html && editorRef.current) {
        editorRef.current.innerHTML = sanitizeHtml(draft.html);
        docNameRef.current = draft.name || 'Document';
        setDocName(docNameRef.current);
        updateStats();
      }
      const [queued] = takeQueuedFiles(DOC_EDITOR_ACCEPT, false);
      if (queued) {
        if (editorEmpty()) openFile(queued);
        else setPendingOpen(queued);
      }
    })();
    return () => {
      cancelled = true;
      clearTimeout(draftTimer.current);
    };
    // Run once on open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Reflect bold/italic/list state of the caret in the toolbar
  useEffect(() => {
    const onSelection = () => {
      const sel = window.getSelection();
      if (!sel?.anchorNode || !editorRef.current?.contains(sel.anchorNode)) return;
      setFormats({
        bold: document.queryCommandState('bold'),
        italic: document.queryCommandState('italic'),
        underline: document.queryCommandState('underline'),
        ul: document.queryCommandState('insertUnorderedList'),
        ol: document.queryCommandState('insertOrderedList'),
      });
    };
    document.addEventListener('selectionchange', onSelection);
    return () => document.removeEventListener('selectionchange', onSelection);
  }, []);

  const exec = (command: string, value?: string) => {
    triggerHaptic(10);
    editorRef.current?.focus();
    document.execCommand(command, false, value);
    updateStats();
    saveDraftSoon();
  };

  const insertHtml = (html: string) => exec('insertHTML', html);

  const handlePaste = (e: React.ClipboardEvent) => {
    e.preventDefault();
    const html = e.clipboardData.getData('text/html');
    const text = e.clipboardData.getData('text/plain');
    if (html) insertHtml(sanitizeHtml(html));
    else if (text.includes('\n')) insertHtml(blocksToHtml(textToBlocks(text)));
    else exec('insertText', text);
  };

  const handleInsertImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const { src, w, h } = await prepareImage(file);
      insertHtml(`<p><img src="${src}" data-w="${w}" data-h="${h}" alt=""></p><p><br></p>`);
    } catch {
      showToast('Could not read that image — try a JPG or PNG', 'error');
    }
  };

  const currentBlocks = () => (editorRef.current ? htmlToBlocks(editorRef.current) : []);
  const fileBase = () => sanitizeFilename(docName.trim(), 'Document');

  const handleSaveDocx = async (share: boolean) => {
    if (editorEmpty()) {
      showToast('The document is empty', 'info');
      return;
    }
    setSaving(share ? 'share' : 'docx');
    try {
      const { blocksToDocx } = await import('../../lib/docx');
      const blob = await blocksToDocx(currentBlocks(), docName);
      const name = `${fileBase()}.docx`;
      if (share) {
        const ok = await NativeBridge.shareFile(blob, name, docName, DOCX_MIME);
        if (!ok) showToast('Sharing is not available here — use Save instead', 'info');
      } else {
        const res = await downloadFile(blob, name, DOCX_MIME);
        showToast(res.success ? res.message || `Saved ${name}` : 'Could not save the file', res.success ? 'success' : 'error');
      }
    } catch (err) {
      logger.error('DocEditor', 'Word export failed', err);
      showToast('Could not create the Word file', 'error');
    } finally {
      setSaving(null);
    }
  };

  const handleSavePdf = async () => {
    if (editorEmpty()) {
      showToast('The document is empty', 'info');
      return;
    }
    setSaving('pdf');
    try {
      const { documentToPDF } = await import('../../lib/docPdf');
      const { bytes, pageCount, selectableText } = await documentToPDF(currentBlocks(), docName);
      const name = ensurePdfExtension(fileBase(), 'Document');
      await saveDocumentLocally({
        name,
        sizeBytes: bytes.byteLength,
        pageCount,
        thumbnailUrl: await generateDocumentThumbnail(bytes, ''),
        category: 'convert',
        data: bytes,
      });
      onDocumentSaved?.();
      setPdfPreview({ bytes, name });
      showToast(selectableText ? `PDF saved to Library (${pageCount} page${pageCount === 1 ? '' : 's'})` : 'PDF saved — this script is stored as sharp images', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('DocEditor', 'PDF export failed', err);
      showToast('Could not create the PDF', 'error');
    } finally {
      setSaving(null);
    }
  };

  const openAi = () => {
    const el = editorRef.current;
    const sel = window.getSelection();
    if (el && sel && sel.rangeCount && !sel.isCollapsed && el.contains(sel.getRangeAt(0).commonAncestorContainer)) {
      setAi({ text: sel.toString(), html: false, scope: 'the selected text', range: sel.getRangeAt(0).cloneRange() });
    } else {
      setAi({ text: el ? sanitizeHtml(el.innerHTML) : '', html: true, scope: 'the whole document', range: null });
    }
  };

  const applyAi = (result: string, mode: 'replace' | 'insert') => {
    const el = editorRef.current;
    const request = ai;
    setAi(null);
    if (!el || !request) return;
    el.focus();
    const sel = window.getSelection();
    if (request.range && sel) {
      sel.removeAllRanges();
      sel.addRange(request.range);
      if (mode === 'insert') sel.collapseToEnd();
      const paragraphs = textToBlocks(result);
      if (mode === 'replace' && paragraphs.length <= 1) exec('insertText', result);
      else insertHtml(blocksToHtml(paragraphs));
    } else if (mode === 'replace') {
      // selectAll + insertHTML keeps the change undoable
      document.execCommand('selectAll');
      insertHtml(sanitizeHtml(result));
    } else {
      sel?.selectAllChildren(el);
      sel?.collapseToEnd();
      insertHtml(sanitizeHtml(result));
    }
    showToast('AI changes applied — Undo is available', 'success');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-4 animate-in fade-in duration-300">
      {promptElement}
      <ToolHeader icon={FileText} title="Word Editor" subtitle="Edit Word files, or turn PDFs, scans and photos into editable documents" badge="Offline + AI" badgeVariant="indigo" />

      <div className="grid grid-cols-2 gap-2.5">
        <ActionButton variant="secondary" icon={FolderOpen} onClick={() => openInputRef.current?.click()}>
          Open file
        </ActionButton>
        <ActionButton variant="secondary" icon={FilePlus2} onClick={() => (editorEmpty() ? loadBlocks([]) : setConfirmNew(true))}>
          New document
        </ActionButton>
      </div>
      <p className="text-[11px] text-slate-400 -mt-1 px-1 flex items-center gap-1.5">
        <ScanText className="w-3.5 h-3.5 flex-shrink-0" />
        Opens .docx, .txt, PDFs and photos. Scanned pages and photos are read on your device (OCR).
      </p>
      <input ref={openInputRef} type="file" accept={DOC_EDITOR_ACCEPT} className="hidden" onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (f) requestOpen(f);
      }} />
      <input ref={imageInputRef} type="file" accept="image/*" className="hidden" onChange={handleInsertImage} />

      <div className="flex items-center gap-2 bg-slate-900 border border-slate-800 rounded-2xl px-3 py-1.5">
        <FileText className="w-4 h-4 text-blue-400 flex-shrink-0" />
        <input
          value={docName}
          onChange={(e) => {
            const v = e.target.value.replace(/[/\\?%*:|"<>]/g, '');
            docNameRef.current = v;
            setDocName(v);
            saveDraftSoon();
          }}
          aria-label="Document name"
          placeholder="Document name"
          maxLength={70}
          className="flex-1 min-w-0 bg-transparent text-sm text-slate-100 placeholder-slate-500 focus:outline-none py-1.5"
        />
        <span className="text-[11px] text-slate-500 flex-shrink-0">{words} words</span>
      </div>

      {/* Toolbar sticks under the app header while scrolling a long document */}
      <div className="sticky top-[calc(max(env(safe-area-inset-top),8px)+52px)] z-20 bg-slate-900/95 backdrop-blur border border-slate-800 rounded-2xl p-1 flex items-center gap-0.5 overflow-x-auto no-scrollbar shadow-lg" role="toolbar" aria-label="Formatting">
        <ToolbarButton icon={Undo2} label="Undo" onClick={() => exec('undo')} />
        <ToolbarButton icon={Redo2} label="Redo" onClick={() => exec('redo')} />
        <span className="w-px h-6 bg-slate-800 mx-0.5 flex-shrink-0" />
        <ToolbarButton icon={Bold} label="Bold" active={formats.bold} onClick={() => exec('bold')} />
        <ToolbarButton icon={Italic} label="Italic" active={formats.italic} onClick={() => exec('italic')} />
        <ToolbarButton icon={Underline} label="Underline" active={formats.underline} onClick={() => exec('underline')} />
        <span className="w-px h-6 bg-slate-800 mx-0.5 flex-shrink-0" />
        <ToolbarButton icon={Heading1} label="Heading 1" onClick={() => exec('formatBlock', '<h1>')} />
        <ToolbarButton icon={Heading2} label="Heading 2" onClick={() => exec('formatBlock', '<h2>')} />
        <ToolbarButton icon={Pilcrow} label="Normal text" onClick={() => exec('formatBlock', '<p>')} />
        <ToolbarButton icon={List} label="Bullet list" active={formats.ul} onClick={() => exec('insertUnorderedList')} />
        <ToolbarButton icon={ListOrdered} label="Numbered list" active={formats.ol} onClick={() => exec('insertOrderedList')} />
        <span className="w-px h-6 bg-slate-800 mx-0.5 flex-shrink-0" />
        <ToolbarButton icon={AlignLeft} label="Align left" onClick={() => exec('justifyLeft')} />
        <ToolbarButton icon={AlignCenter} label="Center" onClick={() => exec('justifyCenter')} />
        <ToolbarButton icon={AlignRight} label="Align right" onClick={() => exec('justifyRight')} />
        <ToolbarButton icon={AlignJustify} label="Justify" onClick={() => exec('justifyFull')} />
        <span className="w-px h-6 bg-slate-800 mx-0.5 flex-shrink-0" />
        <ToolbarButton icon={ImagePlus} label="Insert picture" onClick={() => imageInputRef.current?.click()} />
        <ToolbarButton
          icon={Table}
          label="Insert table"
          onClick={() => insertHtml(`<table><tbody>${'<tr>' + '<td><br></td>'.repeat(3) + '</tr>'}${'<tr>' + '<td><br></td>'.repeat(3) + '</tr>'}</tbody></table><p><br></p>`)}
        />
        <ToolbarButton icon={SeparatorHorizontal} label="Page break" onClick={() => insertHtml('<hr data-page-break="true"><p><br></p>')} />
        <span className="w-px h-6 bg-slate-800 mx-0.5 flex-shrink-0" />
        <ToolbarButton icon={Sparkles} label="AI writing help" onClick={openAi} />
      </div>

      <div className="relative rounded-2xl shadow-xl border border-slate-800 bg-white" style={{ background: '#fff' }}>
        {busy && (
          <div className="absolute inset-0 z-10 rounded-2xl bg-white/90 flex flex-col items-center justify-center gap-3 p-6 text-center" role="status">
            <div className="w-10 h-10 border-4 border-blue-500/20 border-t-blue-500 rounded-full animate-spin" />
            <p className="text-sm font-semibold" style={{ color: '#1e293b' }}>{busy.message}</p>
            {busy.progress !== undefined && (
              <div className="w-48 h-1.5 rounded-full bg-slate-200 overflow-hidden">
                <div className="h-full bg-blue-500 transition-all" style={{ width: `${Math.round(busy.progress * 100)}%` }} />
              </div>
            )}
          </div>
        )}
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          role="textbox"
          aria-multiline="true"
          aria-label="Document"
          spellCheck
          data-empty={isEmpty}
          data-placeholder="Start writing, or open a Word file, PDF or photo…"
          onInput={() => {
            updateStats();
            saveDraftSoon();
          }}
          onPaste={handlePaste}
          className="doc-editor min-h-[60vh] px-5 py-6 sm:px-10 sm:py-10"
        />
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 pb-28 md:pb-6">
        <ActionButton variant="primary" size="lg" icon={FileDown} isLoading={saving === 'pdf'} loadingText="Making PDF…" onClick={handleSavePdf}>
          Save as PDF
        </ActionButton>
        <ActionButton variant="indigo" size="lg" icon={FileText} isLoading={saving === 'docx'} loadingText="Saving…" onClick={() => handleSaveDocx(false)}>
          Save Word
        </ActionButton>
        <ActionButton variant="secondary" size="lg" icon={Share2} isLoading={saving === 'share'} loadingText="Preparing…" onClick={() => handleSaveDocx(true)} className="col-span-2 sm:col-span-1">
          Share Word
        </ActionButton>
        <p className="col-span-2 sm:col-span-3 text-[11px] text-slate-500 text-center">Your draft is saved on this device automatically.</p>
      </div>

      {ai && <AiAssistSheet text={ai.text} html={ai.html} scope={ai.scope} onApply={applyAi} onClose={() => setAi(null)} />}

      <ConfirmDialog
        isOpen={!!pendingOpen}
        title="Open another file?"
        message={`“${pendingOpen?.name ?? ''}” will replace the document you are editing. Save it first if you need it.`}
        confirmLabel="Open"
        onConfirm={() => {
          const f = pendingOpen;
          setPendingOpen(null);
          if (f) openFile(f);
        }}
        onCancel={() => setPendingOpen(null)}
      />
      <ConfirmDialog
        isOpen={confirmNew}
        title="Start a new document?"
        message="The current document will be cleared. Save it first if you need it."
        confirmLabel="Clear"
        destructive
        onConfirm={() => {
          setConfirmNew(false);
          loadBlocks([]);
          docNameRef.current = 'Document';
          setDocName('Document');
        }}
        onCancel={() => setConfirmNew(false)}
      />

      <PdfViewerModal isOpen={!!pdfPreview} onClose={() => setPdfPreview(null)} pdfData={pdfPreview?.bytes ?? null} filename={pdfPreview?.name ?? ''} />
    </div>
  );
};
