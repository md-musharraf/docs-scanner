import React, { useEffect, useState } from 'react';
import {
  Sun,
  Moon,
  Monitor,
  Vibrate,
  PartyPopper,
  User,
  PenTool,
  HardDrive,
  Trash2,
  RotateCcw,
  ShieldCheck,
  Info,
  Sparkles,
  KeyRound,
  Eye,
  EyeOff,
  ScanText,
  Check,
  Download,
} from 'lucide-react';
import { OCR_LANGUAGES, ensureLanguage, isLanguageReady, isBundledLanguage, removeLanguage, labelOf } from '../../lib/ocr';
import { useSettings, updateSettings, resetSettings } from '../../core/settings';
import type { ThemeMode } from '../../core/settings';
import type { SavedDocumentMetadata } from '../../core/types';
import { APP_CONFIG } from '../../core/constants';
import { clearAllDocuments, getStorageEstimate } from '../../lib/storage';
import { NativeBridge } from '../../services/nativeBridge';
import { ConfirmDialog } from '../common/ConfirmDialog';
import { useToast } from '../../hooks/useToast';
import { formatFileSize, triggerHaptic } from '../../utils/formatters';
import { logger } from '../../core/logger';

interface SettingsViewProps {
  savedDocs: SavedDocumentMetadata[];
  onLibraryChanged: () => void;
}

const Section: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="space-y-2">
    <h3 className="font-headline text-lg font-semibold text-ink px-0.5">{title}</h3>
    <div className="bg-paper-surface border border-paper-border rounded-xl divide-y divide-paper-border overflow-hidden">
      {children}
    </div>
  </section>
);

const Row: React.FC<{
  icon: React.ElementType;
  title: string;
  subtitle?: string;
  children?: React.ReactNode;
}> = ({ icon: Icon, title, subtitle, children }) => (
  <div className="flex items-center gap-3 px-4 py-3.5 min-h-[60px]">
    <Icon className="w-5 h-5 text-ink-muted flex-shrink-0" />
    <div className="flex-1 min-w-0">
      <div className="text-sm font-bold text-ink">{title}</div>
      {subtitle && <div className="text-xs text-ink-muted mt-0.5 leading-snug">{subtitle}</div>}
    </div>
    {children && <div className="flex-shrink-0">{children}</div>}
  </div>
);

const Switch: React.FC<{ checked: boolean; onChange: (v: boolean) => void; label: string }> = ({
  checked,
  onChange,
  label,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    onClick={() => onChange(!checked)}
    className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer ${
      checked ? 'btn-navy' : 'bg-paper-high border border-paper-border'
    }`}
  >
    <span
      className={`absolute top-1 left-1 w-5 h-5 rounded-full bg-white shadow-sm transition-transform ${
        checked ? 'translate-x-5' : ''
      }`}
    />
  </button>
);

/** Online AI writing assistant: the user's own Claude API key, stored only on this device */
const AiSection: React.FC = () => {
  const settings = useSettings();
  const { showToast } = useToast();
  const [draft, setDraft] = useState('');
  const [show, setShow] = useState(false);
  const hasKey = !!settings.aiApiKey;

  const save = () => {
    const key = draft.trim();
    if (!/^sk-ant-/.test(key)) {
      showToast('That doesn’t look like a Claude API key (it starts with sk-ant-)', 'error');
      return;
    }
    updateSettings({ aiApiKey: key });
    setDraft('');
    showToast('AI assistant is ready', 'success');
  };

  return (
    <Section title="AI assistant (online)">
      <Row
        icon={Sparkles}
        title={hasKey ? 'AI writing help is on' : 'AI writing help is off'}
        subtitle="Improve, fix, shorten or translate text in the Word Editor and Edit PDF. Uses Claude by Anthropic with your own API key; only the text you pick is sent."
      />
      {hasKey ? (
        <div className="flex items-center justify-between gap-3 px-4 py-3">
          <span className="text-xs font-mono text-slate-400 truncate">
            {show ? settings.aiApiKey : `${settings.aiApiKey.slice(0, 10)}…${settings.aiApiKey.slice(-4)}`}
          </span>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button type="button" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide key' : 'Show key'} className="w-9 h-9 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer">
              {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => {
                updateSettings({ aiApiKey: '' });
                showToast('AI key removed', 'info');
              }}
              className="text-xs font-semibold text-red-400 px-2 py-1.5 rounded-lg hover:bg-red-500/10 cursor-pointer"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <form
          className="px-4 py-3 space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <label htmlFor="ai-key" className="flex items-center gap-2 text-xs font-semibold text-slate-300">
            <KeyRound className="w-4 h-4 text-slate-400" /> Claude API key
          </label>
          <div className="flex gap-2">
            <input
              id="ai-key"
              type="password"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="sk-ant-…"
              autoComplete="off"
              spellCheck={false}
              className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-blue-500 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
            />
            <button type="submit" disabled={!draft.trim()} className="px-4 rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-40">
              Save
            </button>
          </div>
          <p className="text-[11px] text-slate-500">Get a key at console.anthropic.com. It is stored only on this device.</p>
        </form>
      )}
    </Section>
  );
};

/** Languages for reading scans and photos; English and Hindi ship with the app */
const OcrSection: React.FC = () => {
  const settings = useSettings();
  const { showToast } = useToast();
  const [ready, setReady] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all(OCR_LANGUAGES.map(async (l) => [l.code, await isLanguageReady(l.code)] as const)).then((entries) => {
      if (!cancelled) setReady(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = async (code: string) => {
    const selected = settings.ocrLanguages.includes(code);
    if (selected) {
      if (settings.ocrLanguages.length === 1) {
        showToast('Keep at least one language', 'info');
        return;
      }
      updateSettings({ ocrLanguages: settings.ocrLanguages.filter((c) => c !== code) });
      return;
    }
    if (!ready[code]) {
      setBusy(code);
      try {
        await ensureLanguage(code);
        setReady((r) => ({ ...r, [code]: true }));
        showToast(`${labelOf(code)} downloaded — works offline now`, 'success');
      } catch (err) {
        showToast(err instanceof Error ? err.message : 'Download failed', 'error');
        return;
      } finally {
        setBusy(null);
      }
    }
    updateSettings({ ocrLanguages: [...settings.ocrLanguages, code] });
  };

  const removeDownloaded = async (code: string) => {
    if (isBundledLanguage(code)) return;
    try {
      await removeLanguage(code);
      setReady((r) => ({ ...r, [code]: false }));
      if (settings.ocrLanguages.includes(code)) {
        const remaining = settings.ocrLanguages.filter((c) => c !== code);
        updateSettings({ ocrLanguages: remaining.length ? remaining : ['eng'] });
      }
      showToast(`Removed ${labelOf(code)} offline data`, 'info');
    } catch {
      showToast('Could not remove language data', 'error');
    }
  };

  return (
    <Section title="Text recognition (OCR)">
      <Row
        icon={ScanText}
        title="Languages to read"
        subtitle="Used to read scanned PDFs and photos — fully on your device. English and Hindi are built in; others download once, then work offline. Pick only what you need: each extra language makes reading slower."
      />
      <div className="p-3 flex flex-wrap gap-2">
        {OCR_LANGUAGES.map((l) => {
          const on = settings.ocrLanguages.includes(l.code);
          const bundled = isBundledLanguage(l.code);
          const downloaded = !!ready[l.code] && !bundled;
          return (
            <div key={l.code} className="inline-flex items-center">
              <button
                type="button"
                aria-pressed={on}
                disabled={busy !== null}
                onClick={() => toggle(l.code)}
                className={`flex items-center gap-1.5 px-3 py-2 border text-xs font-semibold cursor-pointer min-h-[38px] disabled:opacity-60 ${
                  downloaded ? 'rounded-l-xl border-r-0' : 'rounded-xl'
                } ${
                  on ? 'border-blue-500 bg-blue-500/10 text-blue-400' : 'border-slate-800 text-slate-300 hover:text-white'
                }`}
              >
                {busy === l.code ? <span className="w-3.5 h-3.5 border-2 border-blue-400/30 border-t-blue-400 rounded-full animate-spin" /> : on ? <Check className="w-3.5 h-3.5" /> : !ready[l.code] && <Download className="w-3.5 h-3.5 text-slate-500" />}
                {l.label}
                {bundled && <span className="text-[9px] uppercase opacity-60">built-in</span>}
              </button>
              {downloaded && (
                <button
                  type="button"
                  onClick={() => removeDownloaded(l.code)}
                  title={`Remove offline data for ${l.label}`}
                  aria-label={`Remove ${l.label}`}
                  className="px-2 py-2 rounded-r-xl border border-slate-800 text-slate-400 hover:text-red-400 hover:bg-red-500/10 cursor-pointer min-h-[38px] flex items-center"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </Section>
  );
};

export const SettingsView: React.FC<SettingsViewProps> = ({ savedDocs, onLibraryChanged }) => {
  const settings = useSettings();
  const { showToast } = useToast();
  const [estimate, setEstimate] = useState<{ usage: number; quota: number } | null>(null);
  const [confirm, setConfirm] = useState<'clear' | 'reset' | null>(null);

  useEffect(() => {
    getStorageEstimate().then(setEstimate);
  }, [savedDocs.length]);

  const libraryBytes = savedDocs.reduce((acc, d) => acc + d.sizeBytes, 0);

  const themeOptions: { id: ThemeMode; label: string; icon: React.ElementType }[] = [
    { id: 'light', label: 'Light', icon: Sun },
    { id: 'dark', label: 'Dark', icon: Moon },
    { id: 'system', label: 'System', icon: Monitor },
  ];

  const handleClearLibrary = async () => {
    setConfirm(null);
    try {
      const count = await clearAllDocuments();
      onLibraryChanged();
      showToast(`Deleted ${count} document${count === 1 ? '' : 's'}`, 'success');
    } catch (err) {
      logger.error('Settings', 'Failed to clear library', err);
      showToast('Could not clear the library', 'error');
    }
  };

  const handleReset = () => {
    setConfirm(null);
    resetSettings();
    showToast('Settings restored to defaults', 'success');
  };

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-in fade-in duration-200">
      <div>
        <h2 className="font-headline text-2xl font-semibold text-ink tracking-tight">Settings</h2>
        <p className="text-xs text-ink-muted mt-0.5">Appearance, OCR &amp; device storage</p>
      </div>

      <Section title="Appearance">
        <div className="p-3.5 space-y-1.5">
          <div className="text-xs font-bold text-ink mb-2">App Theme</div>
          <div className="grid grid-cols-3 gap-1 p-1 rounded-lg bg-paper-container" role="radiogroup" aria-label="Theme">
            {themeOptions.map((opt) => {
              const Icon = opt.icon;
              const active = settings.theme === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => {
                    triggerHaptic(15);
                    updateSettings({ theme: opt.id });
                  }}
                  className={`flex items-center justify-center gap-1.5 py-2 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                    active
                      ? 'bg-paper-surface text-navy border border-paper-border/60 shadow-xs'
                      : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>
        <Row icon={Vibrate} title="Haptic Feedback" subtitle="Vibrate lightly on taps">
          <Switch
            label="Haptic feedback"
            checked={settings.haptics}
            onChange={(v) => updateSettings({ haptics: v })}
          />
        </Row>
        <Row icon={PartyPopper} title="Success Animations" subtitle="Show confetti when a PDF is ready">
          <Switch
            label="Success animation"
            checked={settings.celebrations}
            onChange={(v) => updateSettings({ celebrations: v })}
          />
        </Row>
      </Section>

      <Section title="Defaults & OCR">
        <div className="px-4 py-3.5 space-y-2">
          <label htmlFor="default-author" className="flex items-center gap-3 text-sm font-bold text-ink">
            <User className="w-5 h-5 text-ink-muted" />
            Default Author Name
          </label>
          <input
            id="default-author"
            type="text"
            value={settings.defaultAuthor}
            maxLength={60}
            onChange={(e) => updateSettings({ defaultAuthor: e.target.value })}
            placeholder="Used in PDF properties and Text to PDF"
            className="w-full bg-paper-low border border-paper-border focus:border-navy rounded-lg px-3.5 py-2.5 text-sm text-ink placeholder:text-ink-muted focus:outline-none select-text"
          />
        </div>
        <Row
          icon={PenTool}
          title="Saved Signature"
          subtitle={settings.signatureDataUrl ? '1 signature stored on device' : 'None saved yet'}
        >
          {settings.signatureDataUrl && (
            <div className="flex items-center gap-2">
              <img
                src={settings.signatureDataUrl}
                alt="Saved signature"
                className="h-8 max-w-[80px] object-contain bg-white rounded border border-paper-border"
              />
              <button
                type="button"
                onClick={() => {
                  updateSettings({ signatureDataUrl: '' });
                  showToast('Saved signature removed', 'info');
                }}
                className="text-xs font-bold text-crimson px-2 py-1.5 rounded-lg hover:bg-crimson-bg/40 cursor-pointer"
              >
                Remove
              </button>
            </div>
          )}
        </Row>
      </Section>

      <AiSection />
      <OcrSection />

      <Section title="Storage & Privacy">
        <Row
          icon={HardDrive}
          title="On-Device Storage Used"
          subtitle={
            estimate && estimate.quota > 0
              ? `${savedDocs.length} doc${savedDocs.length === 1 ? '' : 's'} • ${formatFileSize(libraryBytes)} (${formatFileSize(estimate.usage)} / ${formatFileSize(estimate.quota)})`
              : `${savedDocs.length} document${savedDocs.length === 1 ? '' : 's'} • ${formatFileSize(libraryBytes)}`
          }
        >
          <span className="font-mono text-[11px] font-medium px-2.5 py-1 rounded-full bg-[#E4F2E8] text-success">
            Offline
          </span>
        </Row>
        <button
          type="button"
          disabled={savedDocs.length === 0}
          onClick={() => setConfirm('clear')}
          className="w-full flex items-center justify-between px-4 py-3.5 text-left text-sm font-bold text-crimson hover:bg-crimson-bg/30 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
        >
          <span>Clear All Documents</span>
          <Trash2 className="w-4 h-4" />
        </button>
        <button
          type="button"
          onClick={() => setConfirm('reset')}
          className="w-full flex items-center justify-between px-4 py-3.5 text-left text-sm font-bold text-ink hover:bg-paper-low cursor-pointer"
        >
          <span>Reset All Settings</span>
          <RotateCcw className="w-4 h-4 text-ink-muted" />
        </button>
      </Section>

      <Section title="About">
        <Row icon={ShieldCheck} title="Private by design" subtitle="Files never leave your device. No account, no tracking. Only the optional AI assistant goes online, with text you choose." />
        <Row
          icon={Info}
          title={`${APP_CONFIG.appName} v${APP_CONFIG.version}`}
          subtitle={`Running on ${NativeBridge.isNative() ? `Android app (${NativeBridge.getPlatform()})` : 'web browser'}`}
        />
      </Section>

      <ConfirmDialog
        isOpen={confirm === 'clear'}
        title="Delete all documents?"
        message={`This permanently removes all ${savedDocs.length} documents saved in the app. Files you already saved to your phone are not affected.`}
        confirmLabel="Delete all"
        destructive
        onConfirm={handleClearLibrary}
        onCancel={() => setConfirm(null)}
      />
      <ConfirmDialog
        isOpen={confirm === 'reset'}
        title="Reset settings?"
        message="Theme, favorites, recent tools, your saved signature and AI key will be reset. Your documents are kept."
        confirmLabel="Reset"
        onConfirm={handleReset}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
};
