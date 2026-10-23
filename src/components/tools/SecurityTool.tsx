import React, { useState } from 'react';
import { Lock, Unlock, Eye, EyeOff, Download, Share2, ShieldCheck, FileText } from 'lucide-react';
import { ToolHeader } from '../common/ToolHeader';
import { FileDropzone } from '../common/FileDropzone';
import { ActionButton } from '../common/ActionButton';
import { protectPDF, isPdfEncrypted } from '../../lib/pdfSecurity';
import { usePdfUnlocker } from '../../hooks/usePdfUnlocker';
import { saveDocumentLocally, downloadFile, shareDocument } from '../../lib/storage';
import { getPdfPageCount } from '../../lib/pdfRenderer';
import { generateDocumentThumbnail } from '../../utils/fileUtils';
import { ensurePdfExtension, formatFileSize, triggerCelebration, triggerHaptic } from '../../utils/formatters';
import { useToast } from '../../hooks/useToast';
import { logger } from '../../core/logger';

interface SecurityToolProps {
  mode: 'protect' | 'unlock';
  onDocumentSaved?: () => void;
}

interface Result {
  bytes: Uint8Array;
  name: string;
}

const Toggle: React.FC<{ label: string; hint: string; checked: boolean; onChange: (v: boolean) => void }> = ({
  label,
  hint,
  checked,
  onChange,
}) => (
  <label className="flex items-center justify-between gap-3 py-2.5 cursor-pointer">
    <span>
      <span className="block text-sm font-semibold text-slate-200">{label}</span>
      <span className="block text-xs text-slate-400">{hint}</span>
    </span>
    <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="w-5 h-5 accent-amber-500 flex-shrink-0" />
  </label>
);

export const SecurityTool: React.FC<SecurityToolProps> = ({ mode, onDocumentSaved }) => {
  const { showToast } = useToast();
  const isProtect = mode === 'protect';
  const { unlockFiles, promptElement } = usePdfUnlocker();

  const [file, setFile] = useState<File | null>(null);
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [showPw, setShowPw] = useState(false);
  const [allowPrinting, setAllowPrinting] = useState(true);
  const [allowCopying, setAllowCopying] = useState(false);
  const [allowEditing, setAllowEditing] = useState(false);
  const [isWorking, setIsWorking] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const baseName = file ? file.name.replace(/\.pdf$/i, '') : 'document';
  const pwTooShort = password.length > 0 && password.length < 4;
  const mismatch = confirm.length > 0 && confirm !== password;
  const canProtect = !!file && password.length >= 4 && password === confirm;

  const saveToLibrary = async (bytes: Uint8Array, name: string, thumbSource: Uint8Array) => {
    let pageCount = 1;
    try {
      pageCount = await getPdfPageCount(thumbSource);
    } catch {
      // keep default
    }
    await saveDocumentLocally({
      name,
      sizeBytes: bytes.byteLength,
      pageCount,
      // Locked PDFs can't be rendered without the password, so thumbnail the source
      thumbnailUrl: await generateDocumentThumbnail(thumbSource, ''),
      category: 'tools',
      data: bytes,
    });
    onDocumentSaved?.();
  };

  const handleFile = async (files: File[]) => {
    const chosen = files[0];
    if (!chosen) return;
    setResult(null);
    if (isProtect) {
      try {
        await getPdfPageCount(await chosen.arrayBuffer());
        setFile(chosen);
      } catch {
        showToast('Could not open this PDF. It may be damaged.', 'error');
      }
      return;
    }
    if (!(await isPdfEncrypted(await chosen.arrayBuffer()))) {
      showToast("This PDF isn't password-protected", 'info');
      return;
    }
    const [picked] = await unlockFiles([chosen]);
    if (!picked) return;
    setFile(picked);
    setIsWorking(true);
    try {
      const bytes = new Uint8Array(await picked.arrayBuffer());
      const name = ensurePdfExtension(`${picked.name.replace(/\.pdf$/i, '')}_unlocked`);
      await saveToLibrary(bytes, name, bytes);
      setResult({ bytes, name });
      showToast('Password removed — saved to Library', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('Security', 'Unlock save failed', err);
      showToast('Could not save the unlocked PDF', 'error');
    } finally {
      setIsWorking(false);
    }
  };

  const handleProtect = async () => {
    if (!file || !canProtect) return;
    setIsWorking(true);
    try {
      const source = new Uint8Array(await file.arrayBuffer());
      const bytes = await protectPDF(source, { userPassword: password, allowPrinting, allowCopying, allowEditing });
      const name = ensurePdfExtension(`${baseName}_protected`);
      await saveToLibrary(bytes, name, source);
      setResult({ bytes, name });
      showToast('PDF locked with password', 'success');
      triggerCelebration();
    } catch (err) {
      logger.error('Security', 'Protect failed', err);
      showToast('Could not protect this PDF', 'error');
    } finally {
      setIsWorking(false);
    }
  };

  const handleSave = async () => {
    if (!result) return;
    const res = await downloadFile(result.bytes, result.name);
    showToast(res.success ? res.message || `Saved ${result.name}` : 'Could not save file', res.success ? 'success' : 'error');
  };

  const reset = () => {
    triggerHaptic(15);
    setFile(null);
    setResult(null);
    setPassword('');
    setConfirm('');
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 animate-in fade-in duration-300">
      {promptElement}
      <ToolHeader
        icon={isProtect ? Lock : Unlock}
        title={isProtect ? 'Protect PDF' : 'Unlock PDF'}
        subtitle={isProtect ? 'Add a password so only people you trust can open it' : 'Remove a password you know from a locked PDF'}
        badge={isProtect ? 'AES-256' : 'Offline'}
        badgeVariant="amber"
      />

      {!file && (
        <FileDropzone
          onFilesSelected={handleFile}
          accept="application/pdf"
          title={isProtect ? 'Select a PDF to protect' : 'Select a locked PDF'}
          subtitle={isProtect ? 'Contracts, bank statements, ID copies…' : "You'll be asked for its current password"}
          autoUnlock={isProtect}
        />
      )}

      {file && !result && isProtect && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-4">
          <div className="flex items-center gap-3">
            <span className="w-10 h-10 rounded-xl bg-rose-500/12 text-rose-400 flex items-center justify-center flex-shrink-0">
              <FileText className="w-5 h-5" />
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white truncate">{file.name}</p>
              <p className="text-xs text-slate-400">{formatFileSize(file.size)}</p>
            </div>
            <button type="button" onClick={reset} className="text-xs font-semibold text-slate-400 px-2 py-1.5 rounded-lg hover:bg-slate-800 cursor-pointer">
              Change
            </button>
          </div>

          <div className="space-y-2.5">
            <div className="relative">
              <input
                type={showPw ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="New password (min 4 characters)"
                autoComplete="new-password"
                className="w-full bg-slate-950 border border-slate-800 focus:border-amber-500 rounded-xl pl-3.5 pr-11 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                aria-label={showPw ? 'Hide password' : 'Show password'}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-slate-400 cursor-pointer"
              >
                {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <input
              type={showPw ? 'text' : 'password'}
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              placeholder="Confirm password"
              autoComplete="new-password"
              className={`w-full bg-slate-950 border rounded-xl px-3.5 py-3 text-sm text-slate-100 placeholder-slate-500 focus:outline-none ${
                mismatch ? 'border-red-500' : 'border-slate-800 focus:border-amber-500'
              }`}
            />
            {pwTooShort && <p className="text-xs text-amber-400">Use at least 4 characters.</p>}
            {mismatch && <p className="text-xs text-red-400">Passwords don't match.</p>}
          </div>

          <div className="divide-y divide-slate-800 border-t border-b border-slate-800">
            <Toggle label="Allow printing" hint="People with the password can print it" checked={allowPrinting} onChange={setAllowPrinting} />
            <Toggle label="Allow copying text" hint="Let readers copy text and images" checked={allowCopying} onChange={setAllowCopying} />
            <Toggle label="Allow editing" hint="Let readers change pages and annotate" checked={allowEditing} onChange={setAllowEditing} />
          </div>

          <p className="text-xs text-slate-400">
            ⚠️ Remember this password — it can't be recovered. The original PDF stays unchanged.
          </p>

          <ActionButton variant="amber" size="lg" fullWidth icon={Lock} disabled={!canProtect} isLoading={isWorking} loadingText="Encrypting…" onClick={handleProtect}>
            Protect PDF
          </ActionButton>
        </div>
      )}

      {file && !result && !isProtect && isWorking && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center text-sm text-slate-300">Unlocking…</div>
      )}

      {result && (
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-4 text-center">
          <span className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-400 flex items-center justify-center mx-auto">
            <ShieldCheck className="w-7 h-7" />
          </span>
          <div>
            <p className="text-base font-bold text-white">{isProtect ? 'Your PDF is protected' : 'Password removed'}</p>
            <p className="text-xs text-slate-400 mt-1 break-all">
              {result.name} • {formatFileSize(result.bytes.byteLength)} • saved in Library
            </p>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <ActionButton variant="secondary" icon={Share2} onClick={() => shareDocument(result.bytes, result.name)}>
              Share
            </ActionButton>
            <ActionButton variant="primary" icon={Download} onClick={handleSave}>
              Save to phone
            </ActionButton>
          </div>
          <button type="button" onClick={reset} className="text-sm font-semibold text-blue-400 cursor-pointer min-h-[40px]">
            {isProtect ? 'Protect another PDF' : 'Unlock another PDF'}
          </button>
        </div>
      )}
    </div>
  );
};
