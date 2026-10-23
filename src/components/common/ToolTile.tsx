import React from 'react';
import { Star, ChevronRight } from 'lucide-react';
import type { ToolDefinition } from '../../core/tools';
import { TOOL_COLOR_CLASSES } from '../../core/tools';

interface ToolTileProps {
  tool: ToolDefinition;
  onOpen: (tool: ToolDefinition) => void;
  /** compact = icon grid cell, row = full-width list row with description */
  variant?: 'compact' | 'row';
  isFavorite?: boolean;
  onToggleFavorite?: (tool: ToolDefinition) => void;
}

export const ToolTile: React.FC<ToolTileProps> = ({
  tool,
  onOpen,
  variant = 'compact',
  isFavorite,
  onToggleFavorite,
}) => {
  const Icon = tool.icon;
  const colors = TOOL_COLOR_CLASSES[tool.color];

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={() => onOpen(tool)}
        className="group flex flex-col items-center gap-2 p-2.5 rounded-2xl cursor-pointer touch-press hover:bg-slate-800/60 transition-colors text-center"
      >
        <span className={`w-14 h-14 rounded-2xl border flex items-center justify-center ${colors.tile}`}>
          <Icon className="w-6 h-6" />
        </span>
        <span className="text-[11px] sm:text-xs font-semibold text-slate-200 leading-tight line-clamp-2">
          {tool.title}
        </span>
      </button>
    );
  }

  return (
    <div className="flex items-center bg-slate-900 border border-slate-800 rounded-2xl hover:border-slate-700 transition-colors">
      <button
        type="button"
        onClick={() => onOpen(tool)}
        className="flex-1 flex items-center gap-3.5 p-3.5 text-left cursor-pointer min-w-0 touch-press"
      >
        <span className={`w-12 h-12 rounded-xl border flex items-center justify-center flex-shrink-0 ${colors.tile}`}>
          <Icon className="w-5 h-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-white">{tool.title}</span>
          <span className="block text-xs text-slate-400 leading-snug line-clamp-2 mt-0.5">
            {tool.description}
          </span>
        </span>
        <ChevronRight className="w-4 h-4 text-slate-500 flex-shrink-0" />
      </button>
      {onToggleFavorite && (
        <button
          type="button"
          onClick={() => onToggleFavorite(tool)}
          aria-label={isFavorite ? `Remove ${tool.title} from favorites` : `Add ${tool.title} to favorites`}
          aria-pressed={isFavorite}
          className="w-11 h-11 mr-1.5 rounded-full flex items-center justify-center cursor-pointer hover:bg-slate-800 flex-shrink-0"
        >
          <Star
            className={`w-5 h-5 ${isFavorite ? 'fill-amber-400 text-amber-400' : 'text-slate-500'}`}
          />
        </button>
      )}
    </div>
  );
};
