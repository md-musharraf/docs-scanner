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
    <div className="max-w-3xl mx-auto space-y-5 animate-in fade-in duration-300">
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">All Tools</h2>
        <p className="text-xs text-slate-400 mt-0.5">
          {TOOLS.length} tools • Tap <span className="text-amber-400 font-semibold">★</span> to pin a tool to Home
        </p>
      </div>

      <div className="relative">
        <Search className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search tools — e.g. sign, compress, merge"
          className="w-full bg-slate-900 border border-slate-800 focus:border-blue-500 rounded-2xl pl-10 pr-10 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none select-text"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {filtered.length === 0 ? (
        <div className="text-center py-12">
          <SearchX className="w-10 h-10 text-slate-600 mx-auto" />
          <p className="text-sm font-semibold text-slate-300 mt-3">No tools match “{query}”</p>
        </div>
      ) : (
        TOOL_GROUPS.map((group) => {
          const groupTools = filtered.filter((t) => t.group === group.id);
          if (groupTools.length === 0) return null;
          return (
            <section key={group.id} className="space-y-2">
              <div className="px-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">{group.title}</h3>
                <p className="text-[11px] text-slate-500">{group.subtitle}</p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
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
