import React, { useMemo, useState } from 'react';
import { Search, X, SearchX } from 'lucide-react';
import type { AppRoute, ToolDefinition } from '../../core/tools';
import { TOOLS, TOOL_GROUPS } from '../../core/tools';
import { useSettings, toggleFavoriteTool } from '../../core/settings';
import { ToolTile } from '../common/ToolTile';
import { triggerHaptic } from '../../utils/formatters';

interface AllToolsViewProps {
  onOpenRoute: (route: AppRoute) => void;
}

export const AllToolsView: React.FC<AllToolsViewProps> = ({ onOpenRoute }) => {
  const { favoriteTools } = useSettings();
  const [query, setQuery] = useState('');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return TOOLS;
    return TOOLS.filter((t) =>
      `${t.title} ${t.description} ${t.keywords}`.toLowerCase().includes(q)
    );
  }, [query]);

  const openTool = (tool: ToolDefinition) => {
    triggerHaptic(20);
    onOpenRoute(tool.route);
  };

  const handleToggleFavorite = (tool: ToolDefinition) => {
    triggerHaptic(15);
    toggleFavoriteTool(tool.id);
  };

  return (
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-200">
      <div>
        <h2 className="font-headline text-2xl font-semibold text-ink tracking-tight">All Tools</h2>
        <p className="text-xs text-ink-muted mt-0.5">
          {TOOLS.length} tools • Tap ★ to pin favorites
        </p>
      </div>

      <div className="relative">
        <Search className="w-5 h-5 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tools — e.g. sign, compress, merge"
          className="w-full min-h-[48px] bg-paper-surface border border-paper-border focus:border-navy rounded-xl pl-10 pr-10 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:outline-none select-text"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-ink-muted hover:bg-paper-container cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-12 rounded-xl bg-paper-surface border border-paper-border">
          <SearchX className="w-9 h-9 text-ink-muted mx-auto" />
          <p className="text-sm font-bold text-ink mt-2">No tools match “{query}”</p>
        </div>
      ) : (
        TOOL_GROUPS.map((group) => {
          const groupTools = filtered.filter((t) => t.group === group.id);
          if (groupTools.length === 0) return null;
          return (
            <section key={group.id} className="space-y-2">
              <div className="flex items-baseline justify-between px-0.5">
                <h3 className="font-headline text-lg font-semibold text-ink">{group.title}</h3>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {groupTools.length} tools
                </span>
              </div>
              <div className="rounded-xl bg-paper-surface border border-paper-border divide-y divide-paper-border overflow-hidden">
                {groupTools.map((tool) => (
                  <ToolTile
                    key={tool.id}
                    tool={tool}
                    variant="row"
                    onOpen={openTool}
                    isFavorite={favoriteTools.includes(tool.id)}
                    onToggleFavorite={handleToggleFavorite}
                  />
                ))}
              </div>
            </section>
          );
        })
      )}
    </div>
  );
};
