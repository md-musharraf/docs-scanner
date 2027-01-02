import React, { useState, useCallback } from 'react';
import { CheckCircle2, AlertCircle, Info, X } from 'lucide-react';
import { ToastContext } from '../../core/toastContext';
import type { ToastItem, ToastType } from '../../core/toastContext';

export const ToastProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const showToast = useCallback((message: string, type: ToastType = 'info') => {
    const id = `toast_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`;
    setToasts((prev) => [...prev, { id, message, type }]);

    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3500);
  }, []);

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ showToast }}>
      {children}
      {/* Toast Notification Container */}
      <div
        role="status"
        aria-live="polite"
        className="fixed top-[max(env(safe-area-inset-top),16px)] left-1/2 -translate-x-1/2 z-[100] flex flex-col space-y-2 w-[90%] max-w-sm pointer-events-none"
      >
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`pointer-events-auto flex items-center justify-between p-3.5 rounded-xl border shadow-sm animate-in slide-in-from-top-3 duration-200 ${
              toast.type === 'success'
                ? 'bg-[#E4F2E8] border-[#1B6E3A]/30 text-[#124D28]'
                : toast.type === 'error'
                ? 'bg-crimson-bg border-crimson/30 text-crimson-ink'
                : 'bg-paper-surface border-paper-border text-ink'
            }`}
          >
            <div className="flex items-center space-x-2.5 min-w-0 pr-2">
              {toast.type === 'success' && <CheckCircle2 className="w-5 h-5 text-[#1B6E3A] flex-shrink-0" />}
              {toast.type === 'error' && <AlertCircle className="w-5 h-5 text-crimson flex-shrink-0" />}
              {toast.type === 'info' && <Info className="w-5 h-5 text-navy flex-shrink-0" />}
              <span className="text-xs font-bold leading-snug break-words">{toast.message}</span>
            </div>
            <button
              onClick={() => removeToast(toast.id)}
              aria-label="Dismiss"
              className="p-1 rounded-lg opacity-70 hover:opacity-100 transition-opacity cursor-pointer flex-shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
};
