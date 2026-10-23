import React from 'react';
import { BookOpen, Search, ZoomIn, Moon } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';

interface ReaderViewProps {
  onOpenFile: (file: File) => void;
}

export const ReaderView: React.FC<ReaderViewProps> = ({ onOpenFile }) => {
  const features = [
    { icon: ZoomIn, text: 'Pinch & button zoom' },
    { icon: Search, text: 'Jump to any page' },
    { icon: Moon, text: 'Night & sepia reading modes' },
  ];

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-300">
      <ToolHeader
        icon={BookOpen}
        title="PDF Reader"
        subtitle="Open any PDF on your phone to read it comfortably"
        badge="Offline"
        badgeVariant="cyan"
      />
      <FileDropzone
        onFilesSelected={(files) => files[0] && onOpenFile(files[0])}
        accept="application/pdf,.pdf"
        title="Open a PDF"
        subtitle="Choose a file from your phone or Downloads folder"
      />
      <div className="grid sm:grid-cols-3 gap-2.5">
        {features.map(({ icon: Icon, text }) => (
          <div key={text} className="flex items-center gap-2.5 bg-slate-900 border border-slate-800 rounded-2xl p-3 text-xs text-slate-300">
            <Icon className="w-4 h-4 text-sky-400 flex-shrink-0" />
            {text}
          </div>
        ))}
      </div>
    </div>
  );
};
