import React, { useEffect, useRef, useState } from 'react';
import { UploadCloud, FilePlus, Image as ImageIcon } from 'lucide-react';
import { triggerHaptic } from '../../utils/formatters';
import { usePdfUnlocker } from '../../hooks/usePdfUnlocker';
import { takeQueuedFiles } from '../../services/incomingFiles';

interface FileDropzoneProps {
  onFilesSelected: (files: File[]) => void;
  accept: string;
  multiple?: boolean;
  title: string;
  subtitle?: string;
  icon?: 'pdf' | 'image';
  /** Ask for passwords of locked PDFs and pass decrypted copies on (default true) */
  autoUnlock?: boolean;
}

export const FileDropzone: React.FC<FileDropzoneProps> = ({
  onFilesSelected,
  accept,
  multiple = false,
  title,
  subtitle = 'Drag & drop your files here or tap to browse',
  icon = 'pdf',
  autoUnlock = true,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const { unlockFiles, promptElement } = usePdfUnlocker();

  // Locked PDFs are unlocked (after asking for the password) before any tool sees them
  const deliver = async (files: File[]) => {
    const ready = autoUnlock && accept.includes('pdf') ? await unlockFiles(files) : files;
    if (ready.length > 0) onFilesSelected(ready);
  };

  // Files shared/opened from another app are waiting for this tool: load them straight away
  const deliverRef = useRef(deliver);
  useEffect(() => {
    deliverRef.current = deliver;
  });
  useEffect(() => {
    const queued = takeQueuedFiles(accept, multiple);
    if (queued.length > 0) deliverRef.current(queued);
  }, [accept, multiple]);

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = () => {
    setIsDragging(false);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    triggerHaptic(20);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      deliver(Array.from(e.dataTransfer.files));
    }
  };

  const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      triggerHaptic(20);
      const filesArray = Array.from(e.target.files);
      e.target.value = '';
      deliver(filesArray);
    }
  };

  return (
    <>
      {promptElement}
      <div
        role="button"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        onClick={() => {
          triggerHaptic(15);
          fileInputRef.current?.click();
        }}
        className={`relative group cursor-pointer border border-dashed rounded-xl p-6 sm:p-10 text-center transition-colors duration-150 select-none ${
          isDragging
            ? 'border-navy bg-paper-high'
            : 'border-paper-border bg-paper-surface hover:bg-paper-low'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={accept}
          multiple={multiple}
          className="hidden"
          onChange={handleFileInputChange}
        />

        <div className="flex flex-col items-center justify-center gap-3">
          <div
            className={`w-12 h-12 rounded-lg flex items-center justify-center ${
              icon === 'pdf'
                ? 'bg-crimson-bg text-crimson-ink'
                : 'bg-paper-container text-navy'
            }`}
          >
            {icon === 'pdf' ? (
              <UploadCloud className="w-6 h-6" />
            ) : (
              <ImageIcon className="w-6 h-6" />
            )}
          </div>

          <div className="space-y-1 max-w-sm mx-auto">
            <h3 className="font-headline text-base font-semibold text-ink">
              {title}
            </h3>
            <p className="text-xs text-ink-muted">{subtitle}</p>
          </div>

          <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg btn-navy text-xs font-bold min-h-[40px] touch-press">
            <FilePlus className="w-4 h-4" />
            <span>{multiple ? 'Choose Files' : 'Select File'}</span>
          </div>
        </div>
      </div>
    </>
  );
};
