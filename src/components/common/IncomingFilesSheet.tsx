import React from 'react';
import { X, BookOpen, FolderDown, FileText, Image as ImageIcon } from 'lucide-react';
import type { AppRoute } from '../../core/tools';
import { getToolById, TOOL_COLOR_CLASSES } from '../../core/tools';
import { formatFileSize } from '../../utils/formatters';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface IncomingFilesSheetProps {
  files: File[];
  onClose: () => void;
  onRead: (file: File) => void;
  onSaveToLibrary: (files: File[]) => void;
  onOpenTool: (route: AppRoute, files: File[]) => void;
  /** 'library' hides "Save to Library" and changes the heading */
  source?: 'external' | 'library';
}

const PDF_TOOLS = ['ocr', 'editpdf', 'docedit', 'sign', 'resize', 'protect', 'merge', 'split', 'organize', 'idcard', 'pdf2text', 'ocrpdf', 'pdf2img', 'watermark'];
const IMAGE_TOOLS = ['ocr', 'img2pdf', 'ocrpdf', 'idcard', 'docedit', 'resize'];
const WORD_TOOLS = ['docedit'];

const isWord = (f: File) => /\.docx$/i.test(f.name) || f.type === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

const isPdf = (f: File) => f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf');

/** Action sheet shown when PDFs/photos are opened with or shared to the app */
export const IncomingFilesSheet: React.FC<IncomingFilesSheetProps> = ({ files, onClose, onRead, onSaveToLibrary, onOpenTool, source = 'external' }) => {
  useEscapeKey(true, onClose);
  const pdfs = files.filter(isPdf);
  const images = files.filter((f) => f.type.startsWith('image/'));
  const words = files.filter(isWord);
  const totalSize = files.reduce((a, f) => a + f.size, 0);
  const title =
    files.length === 1
      ? files[0].name
      : `${files.length} files${pdfs.length && images.length ? '' : pdfs.length ? ' (PDF)' : ' (photos)'}`;

  const toolIds = [...new Set([...(pdfs.length ? PDF_TOOLS : []), ...(images.length ? IMAGE_TOOLS : []), ...(words.length ? WORD_TOOLS : [])])];

  return (
    <div className="fixed inset-0 z-[85] bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Shared files"
        onClick={(e) => e.stopPropagation()}
        className="theme-panel w-full sm:max-w-md max-h-[85vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl p-4 space-y-4 shadow-2xl pb-[max(env(safe-area-inset-bottom),16px)] animate-in slide-in-from-bottom-4 duration-200"
      >
        <div className="flex items-start gap-3">
          <span className="w-11 h-11 rounded-xl bg-rose-500/12 text-rose-400 flex items-center justify-center flex-shrink-0">
            {pdfs.length ? <FileText className="w-5 h-5" /> : <ImageIcon className="w-5 h-5" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-400">{source === 'library' ? 'From your Library' : 'Received from another app'}</p>
            <h3 className="text-base font-bold text-white truncate">{title}</h3>
            <p className="text-xs text-slate-400">{formatFileSize(totalSize)}</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer flex-shrink-0">
            <X className="w-5 h-5" />
          </button>
        </div>

        {pdfs.length > 0 && source === 'external' && (
          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => onRead(pdfs[0])}
              className="flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-blue-600 text-white text-sm font-bold cursor-pointer touch-press"
            >
              <BookOpen className="w-5 h-5" />
              Read
            </button>
            <button
              type="button"
              onClick={() => onSaveToLibrary(pdfs)}
              className="flex items-center justify-center gap-2 py-3.5 rounded-2xl bg-slate-800 text-slate-100 text-sm font-bold cursor-pointer touch-press"
            >
              <FolderDown className="w-5 h-5" />
              Save to Library
            </button>
          </div>
        )}

        <div>
          <p className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 px-1">Open in a tool</p>
          <div className="grid grid-cols-3 gap-2">
            {toolIds.map((id) => {
              const tool = getToolById(id);
              if (!tool) return null;
              const Icon = tool.icon;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => onOpenTool(tool.route, files)}
                  className="flex flex-col items-center gap-1.5 p-2.5 rounded-2xl hover:bg-slate-800 cursor-pointer touch-press"
                >
                  <span className={`w-11 h-11 rounded-xl border flex items-center justify-center ${TOOL_COLOR_CLASSES[tool.color].tile}`}>
                    <Icon className="w-5 h-5" />
                  </span>
                  <span className="text-[11px] font-semibold text-slate-200 text-center leading-tight">{tool.title}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
