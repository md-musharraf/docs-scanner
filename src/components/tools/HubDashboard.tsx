import React from 'react';
import {
  Camera,
  Images,
  BookOpen,
  FileText,
  Eye,
  Download,
  Share2,
  ChevronRight,
  Pencil,
  ShieldCheck,
  History,
} from 'lucide-react';
import type { ActiveTab, AppRoute, ToolDefinition } from '../../core/tools';
import { TOOLS, getToolById } from '../../core/tools';
import type { SavedDocumentMetadata } from '../../core/types';
import { useSettings } from '../../core/settings';
import { ToolTile } from '../common/ToolTile';
import { formatFileSize, formatDate, triggerHaptic } from '../../utils/formatters';

interface HubDashboardProps {
  onSelectTab: (tab: ActiveTab) => void;
  onOpenRoute: (route: AppRoute) => void;
  onOpenLocalPdf: (file: File) => void;
  savedDocs: SavedDocumentMetadata[];
  onOpenPreview: (doc: SavedDocumentMetadata) => void;
  onDownloadDoc: (doc: SavedDocumentMetadata) => void;
  onShareDoc: (doc: SavedDocumentMetadata) => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export const HubDashboard: React.FC<HubDashboardProps> = ({
  onSelectTab,
  onOpenRoute,
  onOpenLocalPdf,
  savedDocs,
  onOpenPreview,
  onDownloadDoc,
  onShareDoc,
}) => {
  const settings = useSettings();

  const favorites = settings.favoriteTools
    .map((id) => getToolById(id))
    .filter((t): t is ToolDefinition => !!t);
  // Fill the grid up to 8 tiles with other tools so Home is never sparse
  const quickTools = [...favorites, ...TOOLS.filter((t) => !favorites.includes(t))].slice(0, 8);

  const recentTools = settings.recentTools
    .map((id) => getToolById(id))
    .filter((t): t is ToolDefinition => !!t)
    .slice(0, 4);

  const totalBytes = savedDocs.reduce((acc, d) => acc + d.sizeBytes, 0);
  const recentDocs = savedDocs.slice(0, 5);

  const openTool = (tool: ToolDefinition) => {
    triggerHaptic(20);
    onOpenRoute(tool.route);
  };

  const primaryActions = [
    {
      label: 'Scan',
      hint: 'Camera',
      icon: Camera,
      className: 'bg-blue-600 text-white',
      onClick: () => onOpenRoute({ tab: 'scan' }),
    },
    {
      label: 'Photos',
      hint: 'to PDF',
      icon: Images,
      className: 'bg-emerald-600 text-white',
      onClick: () => onOpenRoute({ tab: 'img2pdf' }),
    },
    {
      label: 'Open PDF',
      hint: 'Reader',
      icon: BookOpen,
      className: 'bg-slate-800 text-slate-100 border border-slate-700',
      onClick: undefined,
    },
  ];

  return (
    <div className="max-w-5xl mx-auto space-y-6 animate-in fade-in duration-300">
      {/* Greeting & primary actions */}
      <section className="bg-slate-900 border border-slate-800 rounded-3xl p-4 sm:p-6 shadow-sm">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold text-slate-400">{getGreeting()}</p>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight mt-0.5">
              What would you like to do?
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onSelectTab('saved')}
            className="text-right flex-shrink-0 cursor-pointer rounded-xl px-2 py-1 hover:bg-slate-800"
          >
            <span className="block text-lg font-extrabold text-blue-400 leading-none">{savedDocs.length}</span>
            <span className="block text-[10px] text-slate-400 font-medium mt-1">
              {formatFileSize(totalBytes)} saved
            </span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2.5 sm:gap-3 mt-4">
          {primaryActions.map((action) => {
            const Icon = action.icon;
            const content = (
              <>
                <Icon className="w-6 h-6" />
                <span className="text-sm font-bold leading-none">{action.label}</span>
                <span className="text-[10px] opacity-80 leading-none">{action.hint}</span>
              </>
            );
            const className = `flex flex-col items-center justify-center gap-1.5 rounded-2xl py-4 cursor-pointer touch-press shadow-sm ${action.className}`;

            // "Open PDF" is a label around a hidden file input, so no ref is needed
            if (!action.onClick) {
              return (
                <label key={action.label} className={className} onClick={() => triggerHaptic(25)}>
                  <input
                    type="file"
                    accept="application/pdf,.pdf"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) onOpenLocalPdf(file);
                      e.target.value = '';
                    }}
                  />
                  {content}
                </label>
              );
            }

            const onClick = action.onClick;
            return (
              <button
                key={action.label}
                type="button"
                onClick={() => {
                  triggerHaptic(25);
                  onClick();
                }}
                className={className}
              >
                {content}
              </button>
            );
          })}
        </div>
      </section>

      {/* Favorite tools grid */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-white">Quick Tools</h3>
          <button
            type="button"
            onClick={() => onSelectTab('alltools')}
            className="text-xs font-semibold text-blue-400 hover:text-blue-300 cursor-pointer flex items-center gap-1 min-h-[32px]"
          >
            <Pencil className="w-3 h-3" />
            <span>All tools & favorites</span>
          </button>
        </div>
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-2 sm:p-3 grid grid-cols-4 sm:grid-cols-8 gap-1">
          {quickTools.map((tool) => (
            <ToolTile key={tool.id} tool={tool} onOpen={openTool} variant="compact" />
          ))}
        </div>
      </section>

      {/* Recently used tools */}
      {recentTools.length > 0 && (
        <section className="space-y-2">
          <h3 className="text-sm font-bold text-white px-1 flex items-center gap-1.5">
            <History className="w-4 h-4 text-slate-400" />
            Recently Used
          </h3>
          <div className="flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {recentTools.map((tool) => {
              const Icon = tool.icon;
              return (
                <button
                  key={tool.id}
                  type="button"
                  onClick={() => openTool(tool)}
                  className="flex items-center gap-2 px-3.5 py-2 rounded-full bg-slate-900 border border-slate-800 text-xs font-semibold text-slate-200 whitespace-nowrap cursor-pointer hover:border-slate-700 min-h-[40px]"
                >
                  <Icon className="w-4 h-4 text-blue-400" />
                  {tool.title}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Recent documents */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h3 className="text-sm font-bold text-white">Recent Documents</h3>
          {savedDocs.length > 0 && (
            <button
              type="button"
              onClick={() => onSelectTab('saved')}
              className="text-xs font-semibold text-blue-400 hover:text-blue-300 cursor-pointer flex items-center gap-0.5 min-h-[32px]"
            >
              <span>See all</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {recentDocs.length === 0 ? (
          <div className="bg-slate-900 border border-dashed border-slate-700 rounded-3xl p-6 text-center">
            <div className="w-12 h-12 rounded-2xl bg-slate-800 text-slate-400 flex items-center justify-center mx-auto">
              <FileText className="w-6 h-6" />
            </div>
            <p className="text-sm font-bold text-white mt-3">No documents yet</p>
            <p className="text-xs text-slate-400 mt-1">
              Scan a page or convert photos — your PDFs will appear here.
            </p>
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-3xl divide-y divide-slate-800 overflow-hidden">
            {recentDocs.map((doc) => (
              <div key={doc.id} className="flex items-center gap-3 p-3">
                <button
                  type="button"
                  onClick={() => onOpenPreview(doc)}
                  className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                >
                  <span className="w-11 h-14 rounded-lg overflow-hidden bg-slate-950 border border-slate-800 flex-shrink-0 flex items-center justify-center">
                    {doc.thumbnailUrl ? (
                      <img src={doc.thumbnailUrl} alt="" className="w-full h-full object-cover bg-white" />
                    ) : (
                      <FileText className="w-5 h-5 text-rose-400" />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-white truncate">{doc.name}</span>
                    <span className="block text-[11px] text-slate-400 mt-0.5">
                      {formatDate(doc.createdAt)} • {formatFileSize(doc.sizeBytes)} • {doc.pageCount}{' '}
                      {doc.pageCount === 1 ? 'page' : 'pages'}
                    </span>
                  </span>
                </button>
                <div className="flex items-center flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenPreview(doc)}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    aria-label={`Open ${doc.name}`}
                  >
                    <Eye className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onShareDoc(doc)}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    aria-label={`Share ${doc.name}`}
                  >
                    <Share2 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onDownloadDoc(doc)}
                    className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 cursor-pointer"
                    aria-label={`Save ${doc.name} to device`}
                  >
                    <Download className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Privacy note */}
      <div className="flex items-center gap-3 px-1 text-xs text-slate-400">
        <ShieldCheck className="w-4 h-4 text-emerald-400 flex-shrink-0" />
        <span>Everything is processed on your device. Nothing is uploaded.</span>
      </div>
    </div>
  );
};
