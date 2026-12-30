import React, { useEffect, useState } from 'react';
import { Check, Languages } from 'lucide-react';
import { OCR_LANGUAGES, isLanguageReady, labelOf } from '../../lib/ocr';
import { triggerHaptic } from '../../utils/formatters';

interface OcrLanguageChipsProps {
  selected: string[];
  onChange: (langs: string[]) => void;
  disabled?: boolean;
}

/** Inline selector showing built-in and already-downloaded offline OCR languages */
export const OcrLanguageChips: React.FC<OcrLanguageChipsProps> = ({ selected, onChange, disabled }) => {
  const [available, setAvailable] = useState<string[]>(['eng', 'hin']);

  useEffect(() => {
    let cancelled = false;
    Promise.all(
      OCR_LANGUAGES.map(async (l) => ((await isLanguageReady(l.code)) ? l.code : null))
    ).then((codes) => {
      if (!cancelled) {
        const ready = codes.filter((c): c is string => c !== null);
        if (ready.length) setAvailable(ready);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const toggle = (code: string) => {
    triggerHaptic(15);
    if (selected.includes(code)) {
      if (selected.length === 1) return;
      onChange(selected.filter((c) => c !== code));
    } else {
      onChange([...selected, code]);
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-semibold text-slate-300 flex items-center gap-1.5">
          <Languages className="w-3.5 h-3.5 text-cyan-400" />
          OCR Language
        </span>
        <span className="text-[11px] text-slate-400">More languages in Settings</span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {available.map((code) => {
          const active = selected.includes(code);
          return (
            <button
              key={code}
              type="button"
              aria-pressed={active}
              disabled={disabled}
              onClick={() => toggle(code)}
              className={`flex items-center gap-1 px-2.5 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors min-h-[34px] disabled:opacity-50 ${
                active
                  ? 'bg-cyan-600/20 border-cyan-500 text-cyan-300'
                  : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
              }`}
            >
              {active && <Check className="w-3 h-3" />}
              {labelOf(code)}
            </button>
          );
        })}
      </div>
    </div>
  );
};
