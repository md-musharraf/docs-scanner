import { useCallback, useRef, useState } from 'react';
import { PasswordPrompt } from '../components/common/PasswordPrompt';
import { logger } from '../core/logger';

const ENCRYPT_MARKER = new TextEncoder().encode('/Encrypt');

/** Cheap pre-check: encrypted PDFs carry an /Encrypt key in their (uncompressed) trailer */
function mightBeEncrypted(bytes: Uint8Array): boolean {
  const m = ENCRYPT_MARKER;
  outer: for (let i = bytes.length - m.length; i >= 0; i--) {
    for (let j = 0; j < m.length; j++) {
      if (bytes[i + j] !== m[j]) continue outer;
    }
    return true;
  }
  return false;
}

function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
}

interface PromptState {
  fileName: string;
  error?: string;
  busy?: boolean;
  resolve: (password: string | null) => void;
}

/**
 * Transparently unlock password-protected PDFs chosen by the user.
 * `unlockFiles` asks for each locked file's password and returns decrypted copies;
 * files the user cancels are dropped. Render `promptElement` somewhere in the tree.
 */
export function usePdfUnlocker() {
  const [prompt, setPrompt] = useState<PromptState | null>(null);
  const promptRef = useRef<PromptState | null>(null);

  const ask = useCallback((fileName: string, error?: string) => {
    return new Promise<string | null>((resolve) => {
      const state = { fileName, error, resolve };
      promptRef.current = state;
      setPrompt(state);
    });
  }, []);

  const unlockFiles = useCallback(
    async (files: File[]): Promise<File[]> => {
      const out: File[] = [];
      for (const file of files) {
        if (!isPdf(file)) {
          out.push(file);
          continue;
        }
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (!mightBeEncrypted(bytes)) {
          out.push(file);
          continue;
        }
        const { isPdfEncrypted, unlockPDF, WrongPasswordError } = await import('../lib/pdfSecurity');
        if (!(await isPdfEncrypted(bytes))) {
          out.push(file);
          continue;
        }
        // Owner-password-only PDFs open without a password everywhere; decrypt silently
        try {
          const opened = await unlockPDF(bytes, '');
          out.push(new File([opened as BlobPart], file.name, { type: 'application/pdf', lastModified: file.lastModified }));
          continue;
        } catch {
          // a real password is needed: ask for it below
        }

        let error: string | undefined;
        for (;;) {
          const password = await ask(file.name, error);
          if (password === null) break; // user cancelled this file
          setPrompt((p) => (p ? { ...p, busy: true, error: undefined } : p));
          try {
            const unlocked = await unlockPDF(bytes, password);
            out.push(new File([unlocked as BlobPart], file.name, { type: 'application/pdf', lastModified: file.lastModified }));
            break;
          } catch (err) {
            if (!(err instanceof WrongPasswordError)) logger.error('PdfUnlocker', 'Unlock failed', err);
            error = err instanceof WrongPasswordError ? 'Wrong password — try again' : 'Could not open this PDF';
          }
        }
        promptRef.current = null;
        setPrompt(null);
      }
      return out;
    },
    [ask]
  );

  const promptElement = prompt ? (
    <PasswordPrompt
      key={prompt.fileName + (prompt.error || '')}
      fileName={prompt.fileName}
      error={prompt.error}
      isBusy={prompt.busy}
      onSubmit={(pw) => promptRef.current?.resolve(pw)}
      onCancel={() => promptRef.current?.resolve(null)}
    />
  ) : null;

  return { unlockFiles, promptElement };
}
