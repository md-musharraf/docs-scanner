import React from 'react';
import { Home, FolderOpen, ScanLine, Settings } from 'lucide-react';
import { triggerHaptic } from '../../utils/formatters';
import type { ActiveTab } from '../../core/tools';

export type { ActiveTab };

interface NavigationProps {
  activeTab: ActiveTab;
  onSelectTab: (tab: ActiveTab) => void;
  savedCount: number;
}

interface NavItem {
  id: ActiveTab;
  label: string;
  icon: React.ElementType;
  badge?: number;
}

export const Navigation: React.FC<NavigationProps> = ({ activeTab, onSelectTab, savedCount }) => {
  const items: NavItem[] = [
    { id: 'hub', label: 'Home', icon: Home },
    { id: 'saved', label: 'Library', icon: FolderOpen, badge: savedCount > 0 ? savedCount : undefined },
    { id: 'scan', label: 'Scan', icon: ScanLine },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  // Any tool screen or "alltools" counts as staying under the Home / Tools hub
  const highlighted: ActiveTab =
    activeTab === 'saved' || activeTab === 'settings' || activeTab === 'scan' ? activeTab : 'hub';

  const handleClick = (tab: ActiveTab) => {
    triggerHaptic(20);
    onSelectTab(tab);
  };

  return (
    <>
      {/* Desktop / tablet: clean ruled top navigation */}
      <nav
        aria-label="Main navigation"
        className="hidden md:flex items-center justify-center border-b border-paper-border bg-paper-surface px-4 py-2 sticky top-[61px] z-20"
      >
        <div className="flex items-center gap-1.5">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = highlighted === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleClick(item.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-full text-sm font-bold transition-colors cursor-pointer min-h-[40px] ${
                  isActive
                    ? 'btn-navy'
                    : 'text-ink-muted hover:text-ink hover:bg-paper-container'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`font-mono text-[11px] min-w-[20px] px-1.5 rounded-full font-medium tabular-nums ${
                      isActive ? 'bg-white/20 text-current' : 'bg-paper-container text-ink-muted'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>

      {/* Mobile: clean Paper & Ink 4-tab bottom bar */}
      <nav
        aria-label="Bottom navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-paper-surface border-t border-paper-border pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 h-16 max-w-lg mx-auto">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = highlighted === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-label={item.id === 'scan' ? 'Scan document' : item.label}
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleClick(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  isActive ? 'text-navy' : 'text-ink-muted active:text-ink'
                }`}
              >
                <span
                  className={`flex items-center justify-center w-14 h-7 rounded-full transition-colors ${
                    isActive ? 'bg-paper-high' : ''
                  }`}
                >
                  <Icon className="w-5 h-5" strokeWidth={isActive ? 2.2 : 1.8} />
                </span>
                <span className="text-[11px] font-bold leading-none">{item.label}</span>
                {item.badge !== undefined && (
                  <span className="absolute top-1.5 left-1/2 ml-2 font-mono text-[9px] min-w-[16px] h-4 px-1 rounded-full bg-crimson text-white font-bold flex items-center justify-center tabular-nums">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
};
