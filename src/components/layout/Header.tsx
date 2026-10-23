import React from 'react';
import { FileText, ArrowLeft, Smartphone, Sun, Moon, ShieldCheck } from 'lucide-react';
import { APP_CONFIG } from '../../core/constants';
import { triggerHaptic } from '../../utils/formatters';
import { useResolvedTheme, updateSettings } from '../../core/settings';

interface HeaderProps {
  /** Title of the current tool screen; when set the header shows a back button */
  title?: string;
  onBack?: () => void;
  onInstallClick?: () => void;
  canInstall?: boolean;
}

export const Header: React.FC<HeaderProps> = ({ title, onBack, onInstallClick, canInstall }) => {
  const isDark = useResolvedTheme() === 'dark';

  const toggleTheme = () => {
    triggerHaptic(20);
    updateSettings({ theme: isDark ? 'light' : 'dark' });
  };

  return (
    <header
      className="sticky top-0 z-30 w-full bg-slate-900 border-b border-slate-800 px-3 sm:px-6 pt-[max(env(safe-area-inset-top),8px)] pb-2"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 min-h-[44px]">
        {title && onBack ? (
          <div className="flex items-center gap-1 min-w-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onBack();
              }}
              aria-label="Go back"
              className="w-10 h-10 -ml-1 rounded-full flex items-center justify-center text-slate-200 hover:bg-slate-800 cursor-pointer flex-shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <h1 className="text-base sm:text-lg font-bold text-white truncate">{title}</h1>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center flex-shrink-0 shadow-sm">
              <FileText className="w-5 h-5 text-white" />
            </div>
            <div className="min-w-0 leading-tight">
              <h1 className="text-base sm:text-lg font-extrabold text-white tracking-tight truncate">
                {APP_CONFIG.appName}
              </h1>
              <p className="text-[11px] text-slate-400 font-medium truncate flex items-center gap-1">
                <ShieldCheck className="w-3 h-3 text-emerald-400" />
                Private • Works offline
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center gap-1.5 flex-shrink-0">
          {canInstall && onInstallClick && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onInstallClick();
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer min-h-[36px]"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>Install</span>
            </button>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
            title={isDark ? 'Light theme' : 'Dark theme'}
            className="w-10 h-10 rounded-full flex items-center justify-center text-slate-300 hover:bg-slate-800 cursor-pointer"
          >
            {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </div>
    </header>
  );
};
