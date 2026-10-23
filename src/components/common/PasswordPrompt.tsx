import React, { useState } from 'react';
import { Lock, Eye, EyeOff } from 'lucide-react';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface PasswordPromptProps {
  fileName: string;
  error?: string;
  isBusy?: boolean;
  onSubmit: (password: string) => void;
  onCancel: () => void;
}

/** Bottom-sheet dialog asking for the password of a locked PDF */
export const PasswordPrompt: React.FC<PasswordPromptProps> = ({ fileName, error, isBusy, onSubmit, onCancel }) => {
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  useEscapeKey(true, onCancel);

  return (
    <div className="fixed inset-0 z-[95] bg-black/60 flex items-end sm:items-center justify-center p-4" onClick={onCancel} role="presentation">
      <form
        role="dialog"
        aria-modal="true"
        aria-label="Enter PDF password"
        onClick={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (password) onSubmit(password);
        }}
        className="theme-panel w-full max-w-sm bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4 shadow-2xl mb-[env(safe-area-inset-bottom)]"
      >
        <div className="flex items-start gap-3">
          <span className="w-10 h-10 rounded-full bg-amber-500/15 text-amber-400 flex items-center justify-center flex-shrink-0">
            <Lock className="w-5 h-5" />
          </span>
          <div className="min-w-0">
            <h3 className="text-base font-bold text-white">Password required</h3>
            <p className="text-sm text-slate-400 mt-0.5 break-all">“{fileName}” is locked. Enter its password to continue.</p>
          </div>
        </div>
        <div className="relative">
          <input
            type={show ? 'text' : 'password'}
            value={password}
            autoFocus
            onChange={(e) => setPassword(e.target.value)}
            placeholder="PDF password"
            className={`w-full bg-slate-950 border rounded-xl pl-3.5 pr-11 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none ${
              error ? 'border-red-500' : 'border-slate-800 focus:border-blue-500'
            }`}
          />
          <button
            type="button"
            onClick={() => setShow((s) => !s)}
            aria-label={show ? 'Hide password' : 'Show password'}
            className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 cursor-pointer"
          >
            {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
        {error && <p className="text-xs font-semibold text-red-400 -mt-2">{error}</p>}
        <div className="grid grid-cols-2 gap-2.5">
          <button type="button" onClick={onCancel} className="py-3 rounded-xl bg-slate-800 text-slate-100 text-sm font-semibold cursor-pointer">
            Cancel
          </button>
          <button
            type="submit"
            disabled={!password || isBusy}
            className="py-3 rounded-xl bg-blue-600 text-white text-sm font-semibold cursor-pointer disabled:opacity-50"
          >
            {isBusy ? 'Unlocking…' : 'Unlock'}
          </button>
        </div>
      </form>
    </div>
  );
};
