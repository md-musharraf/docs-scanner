import React from 'react';
import { FileText, ArrowLeft, Smartphone, Sun, Moon, CloudOff } from 'lucide-react';
import { APP_CONFIG } from '../../core/constants';
import { triggerHaptic } from '../../utils/formatters';
import { useResolvedTheme, updateSettings } from '../../core/settings';

interface HeaderProps {
  /** Title of the current tool screen; when set the header shows a back button */
  title?: string;
  subtitle?: string;
  onBack?: () => void;
  onInstallClick?: () => void;
  canInstall?: boolean;
}

export const Header: React.FC<HeaderProps> = ({ title, subtitle, onBack, onInstallClick, canInstall }) => {
  const isDark = useResolvedTheme() === 'dark';

  const toggleTheme = () => {
    triggerHaptic(20);
    updateSettings({ theme: isDark ? 'light' : 'dark' });
  };

  return (
    <header className="sticky top-0 z-30 w-full bg-paper-bg border-b border-paper-border px-4 sm:px-6 pt-[max(env(safe-area-inset-top),8px)] pb-2.5">
      <div className="max-w-5xl mx-auto flex items-center justify-between gap-3 min-h-[44px]">
        {title && onBack ? (
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic(20);
                onBack();
              }}
              aria-label="Go back"
              className="w-10 h-10 rounded-full bg-paper-surface border border-paper-border flex items-center justify-center text-ink hover:bg-paper-low transition-colors cursor-pointer flex-shrink-0 touch-press"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0 leading-tight">
              <h1 className="font-headline text-lg sm:text-xl font-bold text-ink truncate">{title}</h1>
              {subtitle && (
                <p className="font-mono text-[11px] text-ink-muted truncate">{subtitle}</p>
              )}
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg btn-navy flex items-center justify-center flex-shrink-0">
              <FileText className="w-5 h-5" />
            </div>
            <div className="min-w-0 leading-tight">
              <h1 className="font-headline text-xl font-semibold text-ink tracking-tight truncate">
                {APP_CONFIG.appName}
              </h1>
              <p className="text-xs text-ink-muted truncate flex items-center gap-1">
                <CloudOff className="w-3 h-3 text-success flex-shrink-0" />
                <span>On-device • Offline</span>
              </p>
            </div>
          </div>
        )}

        <div className="flex items-center gap-2 flex-shrink-0">
          {canInstall && onInstallClick && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic();
                onInstallClick();
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg btn-navy text-xs font-bold cursor-pointer min-h-[36px] touch-press"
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
            className="w-10 h-10 rounded-full bg-paper-surface border border-paper-border flex items-center justify-center text-ink hover:bg-paper-low transition-colors cursor-pointer touch-press"
          >
            {isDark ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
          </button>
        </div>
      </div>
    </header>
  );
};
