import React from 'react';
import { Home, LayoutGrid, Camera, FolderOpen, Settings } from 'lucide-react';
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
    { id: 'alltools', label: 'Tools', icon: LayoutGrid },
    { id: 'scan', label: 'Scan', icon: Camera },
    { id: 'saved', label: 'Library', icon: FolderOpen, badge: savedCount > 0 ? savedCount : undefined },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  // Any tool screen counts as being inside the "Tools" section
  const isMainTab = items.some((i) => i.id === activeTab);
  const highlighted: ActiveTab = isMainTab ? activeTab : 'alltools';

  const handleClick = (tab: ActiveTab) => {
    triggerHaptic(20);
    onSelectTab(tab);
  };

  return (
    <>
      {/* Desktop / tablet: classic segmented top navigation */}
      <nav
        aria-label="Main navigation"
        className="hidden md:flex items-center justify-center border-b border-slate-800 bg-slate-900 px-4 py-2 sticky top-[61px] z-20"
      >
        <div className="flex items-center gap-1">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = highlighted === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleClick(item.id)}
                className={`flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-semibold transition-colors cursor-pointer min-h-[40px] ${
                  isActive
                    ? 'bg-blue-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span>{item.label}</span>
                {item.badge !== undefined && (
                  <span
                    className={`text-[10px] min-w-[18px] px-1.5 rounded-full font-bold ${
                      isActive ? 'bg-white/25 text-white' : 'bg-slate-800 text-slate-300'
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

      {/* Mobile: fixed bottom tab bar with a raised Scan action */}
      <nav
        aria-label="Bottom navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-900 border-t border-slate-800 shadow-[0_-4px_20px_rgba(0,0,0,0.12)] pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-5 h-16 max-w-lg mx-auto">
          {items.map((item) => {
            const Icon = item.icon;
            const isActive = highlighted === item.id;

            if (item.id === 'scan') {
              return (
                <div key={item.id} className="flex justify-center">
                  <button
                    type="button"
                    aria-label="Scan document"
                    aria-current={isActive ? 'page' : undefined}
                    onClick={() => handleClick(item.id)}
                    className="-mt-5 flex flex-col items-center gap-1 cursor-pointer touch-press"
                  >
                    <span
                      className={`w-14 h-14 rounded-full flex items-center justify-center shadow-lg shadow-blue-600/40 border-4 border-slate-900 bg-blue-600 text-white ${
                        isActive ? 'ring-2 ring-blue-400' : ''
                      }`}
                    >
                      <Icon className="w-6 h-6" />
                    </span>
                    <span className={`text-[10px] font-semibold ${isActive ? 'text-blue-400' : 'text-slate-400'}`}>
                      {item.label}
                    </span>
                  </button>
                </div>
              );
            }

            return (
              <button
                key={item.id}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => handleClick(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  isActive ? 'text-blue-400' : 'text-slate-400 active:text-slate-200'
                }`}
              >
                <span
                  className={`flex items-center justify-center w-12 h-7 rounded-full transition-colors ${
                    isActive ? 'bg-blue-500/15' : ''
                  }`}
                >
                  <Icon className="w-5 h-5" />
                </span>
                <span className="text-[10px] font-semibold leading-none">{item.label}</span>
                {item.badge !== undefined && (
                  <span className="absolute top-1.5 left-1/2 ml-2 text-[9px] min-w-[16px] h-4 px-1 rounded-full bg-rose-500 text-white font-bold flex items-center justify-center">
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
