import React, { useEffect, useRef, useState } from 'react';
import { Sparkles, X, Copy, Replace, CornerDownLeft, Languages, WifiOff, KeyRound, Square } from 'lucide-react';
import { AI_ACTIONS, TRANSLATE_LANGUAGES, aiErrorMessage, isAiConfigured, runAi } from '../../lib/ai';
import type { AiAction } from '../../lib/ai';
import { sanitizeHtml } from '../../lib/richText';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { useToast } from '../../hooks/useToast';
import { triggerHaptic } from '../../utils/formatters';

interface AiAssistSheetProps {
  /** Text (or editor HTML when `html`) the AI works on */
  text: string;
  html?: boolean;
  /** What the text is, for the heading: "selected text", "whole document", "this line" */
  scope: string;
  onApply: (result: string, mode: 'replace' | 'insert') => void;
  onClose: () => void;
  /** Hide "Insert below" where only replacing makes sense */
  replaceOnly?: boolean;
}

function useOnline() {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** Bottom sheet with AI writing actions (online, uses the user's own key) */
export const AiAssistSheet: React.FC<AiAssistSheetProps> = ({ text, html = false, scope, onApply, onClose, replaceOnly = false }) => {
  const { showToast } = useToast();
  const online = useOnline();
  const configured = isAiConfigured();
  const [language, setLanguage] = useState('Hindi');
  const [instruction, setInstruction] = useState('');
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [running, setRunning] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  useEscapeKey(true, onClose);
  useEffect(() => () => abortRef.current?.abort(), []);

  const run = async (action: AiAction) => {
    if (!text.trim()) {
      showToast('There is no text to work on yet', 'info');
      return;
    }
    triggerHaptic(20);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setRunning(true);
    setError('');
    setResult('');
    try {
      const out = await runAi({ action, text, language, instruction, html, signal: controller.signal, onText: setResult });
      setResult(out);
    } catch (err) {
      if (!controller.signal.aborted) setError(aiErrorMessage(err));
    } finally {
      if (abortRef.current === controller) setRunning(false);
    }
  };

  const stop = () => {
    abortRef.current?.abort();
    setRunning(false);
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(html ? new DOMParser().parseFromString(result, 'text/html').body.innerText : result);
      showToast('Copied', 'success');
    } catch {
      showToast('Long-press the text to copy it', 'info');
    }
  };

  const blocked = !configured ? 'no-key' : !online ? 'offline' : null;

  return (
    <div className="fixed inset-0 z-[88] bg-black/60 flex items-end sm:items-center justify-center" onClick={onClose} role="presentation">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="AI writing help"
        onClick={(e) => e.stopPropagation()}
        className="theme-panel w-full sm:max-w-lg max-h-[88vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-t-3xl sm:rounded-3xl p-4 space-y-3 shadow-2xl pb-[max(env(safe-area-inset-bottom),16px)] animate-in slide-in-from-bottom-4 fade-in"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-violet-500/15 text-violet-400 flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base font-bold text-white">AI writing help</h3>
              <p className="text-xs text-slate-400 truncate">Working on {scope}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="w-10 h-10 rounded-full flex items-center justify-center text-slate-400 hover:bg-slate-800 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {blocked ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4 text-sm text-slate-300 flex gap-3">
            {blocked === 'no-key' ? <KeyRound className="w-5 h-5 text-amber-400 flex-shrink-0" /> : <WifiOff className="w-5 h-5 text-amber-400 flex-shrink-0" />}
            <p>
              {blocked === 'no-key'
                ? 'The AI assistant runs online with your own Claude API key. Add it in Settings → AI assistant. Everything else in this editor works offline.'
                : "You're offline. AI writing help needs the internet — editing, OCR and saving still work offline."}
            </p>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap gap-2">
              {AI_ACTIONS.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  disabled={running}
                  onClick={() => run(a.id)}
                  className="px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-100 cursor-pointer disabled:opacity-50 min-h-[38px]"
                >
                  {a.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <Languages className="w-4 h-4 text-slate-400 flex-shrink-0" />
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value)}
                aria-label="Translate to"
                className="flex-1 min-w-0 bg-slate-950 border border-slate-800 text-slate-100 text-sm rounded-xl px-3 py-2 min-h-[40px]"
              >
                {TRANSLATE_LANGUAGES.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
              <button type="button" disabled={running} onClick={() => run('translate')} className="px-3 py-2 rounded-xl bg-slate-800 text-xs font-semibold text-slate-100 cursor-pointer disabled:opacity-50 min-h-[40px]">
                Translate
              </button>
            </div>

            <form
              className="flex items-center gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (instruction.trim()) run('custom');
              }}
            >
              <input
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
                placeholder="Or tell the AI what to do…"
                className="flex-1 min-w-0 bg-slate-950 border border-slate-800 focus:border-violet-500 rounded-xl px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none min-h-[40px]"
              />
              <button type="submit" disabled={running || !instruction.trim()} aria-label="Run instruction" className="w-10 h-10 rounded-xl bg-violet-600 text-white flex items-center justify-center cursor-pointer disabled:opacity-40">
                <CornerDownLeft className="w-4 h-4" />
              </button>
            </form>
          </>
        )}

        {(running || result || error) && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-3 space-y-3">
            {error ? (
              <p className="text-sm text-red-400">{error}</p>
            ) : html ? (
              <div className="doc-editor text-sm max-h-[40vh] overflow-y-auto rounded-xl bg-white p-3" dangerouslySetInnerHTML={{ __html: sanitizeHtml(result || '<p>…</p>') }} />
            ) : (
              <p className="text-sm text-slate-100 whitespace-pre-wrap max-h-[40vh] overflow-y-auto select-text">{result || '…'}</p>
            )}
            {running ? (
              <button type="button" onClick={stop} className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-slate-800 text-sm font-semibold text-slate-100 cursor-pointer">
                <Square className="w-4 h-4" /> Stop
              </button>
            ) : (
              result && (
                <div className={`grid gap-2 ${replaceOnly ? 'grid-cols-2' : 'grid-cols-3'}`}>
                  <button type="button" onClick={() => onApply(result, 'replace')} className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-violet-600 text-white text-xs font-bold cursor-pointer min-h-[40px]">
                    <Replace className="w-4 h-4" /> Replace
                  </button>
                  {!replaceOnly && (
                    <button type="button" onClick={() => onApply(result, 'insert')} className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold cursor-pointer min-h-[40px]">
                      <CornerDownLeft className="w-4 h-4" /> Insert below
                    </button>
                  )}
                  <button type="button" onClick={copy} className="flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-slate-800 text-slate-100 text-xs font-bold cursor-pointer min-h-[40px]">
                    <Copy className="w-4 h-4" /> Copy
                  </button>
                </div>
              )
            )}
          </div>
        )}

        {!blocked && <p className="text-[11px] text-slate-500 leading-snug">Uses Claude (Anthropic) online. Only the text shown above is sent; nothing is stored by this app.</p>}
      </div>
    </div>
  );
};
