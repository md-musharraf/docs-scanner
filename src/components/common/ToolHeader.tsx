import React from 'react';
import type { LucideIcon } from 'lucide-react';

interface ToolHeaderProps {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  badge?: string;
  badgeVariant?: 'blue' | 'indigo' | 'emerald' | 'amber' | 'purple' | 'cyan';
  actionSlot?: React.ReactNode;
  children?: React.ReactNode;
}

const colorMap = {
  blue: 'bg-paper-container text-navy',
  indigo: 'bg-paper-container text-navy',
  emerald: 'bg-[#E4F2E8] text-success',
  amber: 'bg-[#FFEEDC] text-warning',
  purple: 'bg-crimson-bg text-crimson-ink',
  cyan: 'bg-paper-container text-navy',
};

export const ToolHeader: React.FC<ToolHeaderProps> = ({
  icon: Icon,
  title,
  subtitle,
  badge,
  badgeVariant = 'blue',
  actionSlot,
  children,
}) => {
  const iconTone = colorMap[badgeVariant] || colorMap.blue;
  const actions = actionSlot || children;

  return (
    <div className="bg-paper-surface border border-paper-border rounded-xl p-4 sm:p-5 transition-colors">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className={`w-10 h-10 rounded-lg flex items-center justify-center flex-shrink-0 ${iconTone}`}>
            <Icon className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-headline text-lg sm:text-xl font-semibold text-ink tracking-tight truncate">
                {title}
              </h2>
              {badge && (
                <span className="font-mono text-[10px] font-medium px-2 py-0.5 rounded-full bg-paper-container text-ink-muted border border-paper-border">
                  {badge}
                </span>
              )}
            </div>
            <p className="text-xs text-ink-muted line-clamp-2 mt-0.5">{subtitle}</p>
          </div>
        </div>

        {actions && (
          <div className="flex items-center gap-2 flex-shrink-0 pt-2 sm:pt-0 border-t sm:border-t-0 border-paper-border">
            {actions}
          </div>
        )}
      </div>
    </div>
  );
};
