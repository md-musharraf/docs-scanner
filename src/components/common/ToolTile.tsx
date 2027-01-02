import React from 'react';
import { Star, ChevronRight } from 'lucide-react';
import type { ToolDefinition } from '../../core/tools';

interface ToolTileProps {
  tool: ToolDefinition;
  onOpen: (tool: ToolDefinition) => void;
  /** compact = icon grid cell, row = ruled index row */
  variant?: 'compact' | 'row';
  isFavorite?: boolean;
  onToggleFavorite?: (tool: ToolDefinition) => void;
}

const CRIMSON_TOOLS = new Set(['img2pdf', 'remove', 'pdf2img']);

export const ToolTile: React.FC<ToolTileProps> = ({
  tool,
  onOpen,
  variant = 'compact',
  isFavorite,
  onToggleFavorite,
}) => {
  const Icon = tool.icon;
  const isCrimson = CRIMSON_TOOLS.has(tool.id);
  const iconTone = isCrimson
    ? 'bg-paper-container text-crimson'
    : 'bg-paper-container text-navy';

  if (variant === 'compact') {
    return (
      <button
        type="button"
        onClick={() => onOpen(tool)}
        className="group flex flex-col items-center gap-2 p-2.5 rounded-lg cursor-pointer touch-press hover:bg-paper-low transition-colors text-center"
      >
        <span className={`w-11 h-11 rounded-lg flex items-center justify-center ${iconTone}`}>
          <Icon className="w-5 h-5" />
        </span>
        <span className="text-[11px] sm:text-xs font-bold text-ink leading-tight line-clamp-2">
          {tool.title}
        </span>
      </button>
    );
  }

  return (
    <div className="flex items-center bg-paper-surface hover:bg-paper-low transition-colors">
      <button
        type="button"
        onClick={() => onOpen(tool)}
        className="flex-1 flex items-center gap-3 px-4 py-3 min-h-[56px] text-left cursor-pointer min-w-0 touch-press"
      >
        <span className={`w-9 h-9 rounded-lg flex items-center justify-center flex-shrink-0 ${iconTone}`}>
          <Icon className="w-5 h-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-bold text-ink leading-snug">{tool.title}</span>
          <span className="block text-xs text-ink-muted leading-snug line-clamp-2 mt-0.5">
            {tool.description}
          </span>
        </span>
        <ChevronRight className="w-4 h-4 text-ink-muted flex-shrink-0" />
      </button>
      {onToggleFavorite && (
        <button
          type="button"
          onClick={() => onToggleFavorite(tool)}
          aria-label={isFavorite ? `Remove ${tool.title} from favorites` : `Add ${tool.title} to favorites`}
          aria-pressed={isFavorite}
          className="w-10 h-10 mr-1.5 rounded-full flex items-center justify-center cursor-pointer hover:bg-paper-container flex-shrink-0"
        >
          <Star
            className={`w-4 h-4 ${isFavorite ? 'fill-amber-500 text-amber-500' : 'text-ink-muted'}`}
          />
        </button>
      )}
    </div>
  );
};
