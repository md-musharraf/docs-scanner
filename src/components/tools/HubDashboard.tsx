import React, { useMemo, useState } from 'react';
import {
  Search,
  X,
  ScanLine,
  Images,
  ArrowRight,
  FileText,
  Eye,
  Download,
  Share2,
  ShieldCheck,
  SearchX,
} from 'lucide-react';
import type { ActiveTab, AppRoute, ToolDefinition, ToolGroup } from '../../core/tools';
import { TOOLS, TOOL_GROUPS } from '../../core/tools';
import type { SavedDocumentMetadata } from '../../core/types';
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

const CHIP_LABELS: Record<ToolGroup, string> = {
  create: 'Create',
  organize: 'Organize',
  edit: 'Edit & Sign',
  security: 'Security',
  convert: 'Read & OCR',
};

export const HubDashboard: React.FC<HubDashboardProps> = ({
  onSelectTab,
  onOpenRoute,
  onOpenLocalPdf,
  savedDocs,
  onOpenPreview,
  onDownloadDoc,
  onShareDoc,
}) => {
  const [query, setQuery] = useState('');
  const [selectedGroup, setSelectedGroup] = useState<'all' | ToolGroup>('all');

  const q = query.trim().toLowerCase();

  const filteredDocs = useMemo(() => {
    if (!q) return savedDocs.slice(0, 3);
    return savedDocs.filter((d) => d.name.toLowerCase().includes(q)).slice(0, 5);
  }, [savedDocs, q]);

  const filteredTools = useMemo(() => {
    return TOOLS.filter((t) => {
      if (selectedGroup !== 'all' && t.group !== selectedGroup) return false;
      if (!q) return true;
      return `${t.title} ${t.description} ${t.keywords}`.toLowerCase().includes(q);
    });
  }, [q, selectedGroup]);

  const totalBytes = savedDocs.reduce((acc, d) => acc + d.sizeBytes, 0);

  const openTool = (tool: ToolDefinition) => {
    triggerHaptic(20);
    onOpenRoute(tool.route);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6 animate-in fade-in duration-200">
      {/* Search Bar */}
      <section aria-label="Search tools and documents">
        <div className="relative flex items-center">
          <Search className="w-5 h-5 text-ink-muted absolute left-3.5 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${TOOLS.length} PDF tools or documents...`}
            className="w-full min-h-[48px] pl-10 pr-10 py-2.5 rounded-xl bg-paper-surface border border-paper-border text-sm text-ink placeholder:text-ink-muted focus:border-navy focus:outline-none select-text"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:bg-paper-container cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </section>

      {/* Primary 2-Up Quick Actions */}
      {!q && (
        <section aria-label="Primary actions" className="grid grid-cols-2 gap-3 items-stretch">
          <button
            type="button"
            onClick={() => {
              triggerHaptic(25);
              onOpenRoute({ tab: 'scan' });
            }}
            className="h-full rounded-xl btn-navy p-4 flex flex-col justify-between gap-4 text-left cursor-pointer touch-press"
          >
            <div className="flex items-center justify-between w-full">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-white/15">
                <ScanLine className="w-5 h-5" />
              </span>
              <ArrowRight className="w-4 h-4 opacity-80" />
            </div>
            <div>
              <h2 className="text-base font-bold leading-snug">Scan Document</h2>
              <p className="text-xs opacity-85 mt-0.5">Auto crop, filters &amp; OCR</p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic(25);
              onOpenRoute({ tab: 'img2pdf' });
            }}
            className="h-full rounded-xl bg-paper-surface border border-paper-border hover:bg-paper-low p-4 flex flex-col justify-between gap-4 text-left cursor-pointer touch-press transition-colors"
          >
            <div className="flex items-center justify-between w-full">
              <span className="inline-flex items-center justify-center w-10 h-10 rounded-lg bg-crimson-bg text-crimson-ink">
                <Images className="w-5 h-5" />
              </span>
              <ArrowRight className="w-4 h-4 text-ink-muted" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink leading-snug">Images to PDF</h2>
              <p className="text-xs text-ink-muted mt-0.5">Batch photos, A4 &amp; lock</p>
            </div>
          </button>
        </section>
      )}

      {/* Recent Files */}
      {(!q || filteredDocs.length > 0) && (
        <section aria-labelledby="recent-docs-heading" className="space-y-2.5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="recent-docs-heading" className="font-headline text-xl font-semibold text-ink">
              {q ? 'Matching Files' : 'Recent Files'}
            </h2>
            <div className="flex items-center gap-3">
              <label className="text-xs font-bold text-ink-muted hover:text-ink cursor-pointer">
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
                Open PDF
              </label>
              <button
                type="button"
                onClick={() => onSelectTab('saved')}
                className="text-xs font-bold text-navy hover:underline cursor-pointer"
              >
                View Library
              </button>
            </div>
          </div>

          {filteredDocs.length === 0 ? (
            <div className="rounded-xl bg-paper-surface border border-dashed border-paper-border p-5 text-center">
              <FileText className="w-7 h-7 text-ink-muted mx-auto" />
              <p className="text-sm font-bold text-ink mt-2">No documents yet</p>
              <p className="text-xs text-ink-muted mt-0.5">
                Scan a page or convert photos — your PDFs appear here offline.
              </p>
            </div>
          ) : (
            <ul className="rounded-xl bg-paper-surface border border-paper-border divide-y divide-paper-border overflow-hidden">
              {filteredDocs.map((doc) => {
                const isOcr = doc.category === 'ocr';
                return (
                  <li
                    key={doc.id}
                    className="px-3.5 py-2.5 min-h-[56px] flex items-center justify-between gap-2 hover:bg-paper-low transition-colors"
                  >
                    <button
                      type="button"
                      onClick={() => onOpenPreview(doc)}
                      className="flex items-center gap-3 flex-1 min-w-0 text-left cursor-pointer"
                    >
                      <span
                        className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${
                          isOcr
                            ? 'bg-paper-container text-navy'
                            : 'bg-crimson-bg text-crimson-ink'
                        }`}
                      >
                        <FileText className="w-4 h-4" />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-sm font-bold text-ink truncate">{doc.name}</span>
                        <span className="block font-mono text-[11px] text-ink-muted tabular-nums mt-0.5 truncate">
                          {doc.pageCount} {doc.pageCount === 1 ? 'page' : 'pages'} • {formatFileSize(doc.sizeBytes)} • {formatDate(doc.createdAt)}
                        </span>
                      </span>
                    </button>
                    <div className="flex items-center flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => onOpenPreview(doc)}
                        aria-label={`Open ${doc.name}`}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-paper-container cursor-pointer"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onShareDoc(doc)}
                        aria-label={`Share ${doc.name}`}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-paper-container cursor-pointer"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDownloadDoc(doc)}
                        aria-label={`Save ${doc.name} to device`}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:text-ink hover:bg-paper-container cursor-pointer"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}

      {/* Category Jump Chips + Complete 22-Tool Directory */}
      <section aria-label="Tool directory" className="space-y-4">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5" role="tablist" aria-label="Tool categories">
          <button
            type="button"
            role="tab"
            aria-selected={selectedGroup === 'all'}
            onClick={() => {
              triggerHaptic(15);
              setSelectedGroup('all');
            }}
            className={`shrink-0 min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
              selectedGroup === 'all'
                ? 'btn-navy'
                : 'bg-paper-surface text-ink border border-paper-border hover:bg-paper-low'
            }`}
          >
            All Tools
          </button>
          {TOOL_GROUPS.map((g) => (
            <button
              key={g.id}
              type="button"
              role="tab"
              aria-selected={selectedGroup === g.id}
              onClick={() => {
                triggerHaptic(15);
                setSelectedGroup(g.id);
              }}
              className={`shrink-0 min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                selectedGroup === g.id
                  ? 'btn-navy'
                  : 'bg-paper-surface text-ink border border-paper-border hover:bg-paper-low'
              }`}
            >
              {CHIP_LABELS[g.id]}
            </button>
          ))}
        </div>

        {filteredTools.length === 0 ? (
          <div className="text-center py-10 rounded-xl bg-paper-surface border border-paper-border">
            <SearchX className="w-8 h-8 text-ink-muted mx-auto" />
            <p className="text-sm font-bold text-ink mt-2">No tools match “{query}”</p>
          </div>
        ) : (
          <div className="space-y-6">
            {TOOL_GROUPS.map((group) => {
              const groupTools = filteredTools.filter((t) => t.group === group.id);
              if (groupTools.length === 0) return null;
              return (
                <section key={group.id} className="space-y-2">
                  <div className="flex items-baseline justify-between">
                    <h3 className="font-headline text-xl font-semibold text-ink">{group.title}</h3>
                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                      {groupTools.length} {groupTools.length === 1 ? 'tool' : 'tools'}
                    </span>
                  </div>
                  <div className="rounded-xl bg-paper-surface border border-paper-border divide-y divide-paper-border overflow-hidden">
                    {groupTools.map((tool) => (
                      <ToolTile key={tool.id} tool={tool} variant="row" onOpen={openTool} />
                    ))}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </section>

      {/* Bottom Offline Privacy Banner */}
      <section className="rounded-xl bg-paper-surface border border-paper-border px-4 py-3.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <span className="w-9 h-9 rounded-full bg-[#E4F2E8] text-success flex items-center justify-center flex-shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-ink">100% Offline &amp; Private</p>
            <p className="font-mono text-[11px] text-ink-muted tabular-nums truncate">
              {savedDocs.length} {savedDocs.length === 1 ? 'document' : 'documents'} • {formatFileSize(totalBytes)} on device
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => onSelectTab('saved')}
          className="text-xs font-bold text-navy hover:underline cursor-pointer flex-shrink-0"
        >
          Manage
        </button>
      </section>
    </div>
  );
};
