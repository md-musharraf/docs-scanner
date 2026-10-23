import { Capacitor, registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import { logger } from '../core/logger';
import { sanitizeFilename } from '../utils/formatters';

interface NativeIncomingFile {
  name: string;
  mimeType: string;
  data: string; // base64
}

interface IncomingFilesPlugin {
  getPending(): Promise<{ files: NativeIncomingFile[] }>;
  addListener(event: 'filesReceived', cb: (e: { files: NativeIncomingFile[] }) => void): Promise<PluginListenerHandle>;
}

const IncomingFiles = registerPlugin<IncomingFilesPlugin>('IncomingFiles');

function toFile(f: NativeIncomingFile): File {
  const bin = atob(f.data);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  // The name is chosen by the sending app
  let name = sanitizeFilename(f.name, 'shared_file');
  if (f.mimeType === 'application/pdf' && !name.toLowerCase().endsWith('.pdf')) name += '.pdf';
  return new File([bytes], name, { type: f.mimeType });
}

/**
 * Listen for files opened with / shared to the app from other Android apps.
 * Returns an unsubscribe function. No-op on the web.
 */
export function listenForIncomingFiles(onFiles: (files: File[]) => void): () => void {
  if (!Capacitor.isNativePlatform()) return () => {};
  let handle: PluginListenerHandle | undefined;
  let cancelled = false;

  const deliver = (raw: NativeIncomingFile[]) => {
    const files = raw.map(toFile).filter((f) => f.size > 0);
    if (files.length && !cancelled) onFiles(files);
  };

  IncomingFiles.addListener('filesReceived', (e) => deliver(e.files))
    .then((h) => {
      handle = h;
      if (cancelled) h.remove();
      return IncomingFiles.getPending();
    })
    .then((res) => res && deliver(res.files))
    .catch((err) => logger.warn('IncomingFiles', 'Plugin unavailable', err));

  return () => {
    cancelled = true;
    handle?.remove();
  };
}

/* ---- Hand-off queue: files waiting for the next tool screen to pick them up ---- */

let queued: File[] = [];

export function queueFilesForTool(files: File[]): void {
  queued = files;
}

function matchesAccept(file: File, accept: string): boolean {
  return accept.split(',').some((token) => {
    const t = token.trim().toLowerCase();
    if (!t) return false;
    if (t.startsWith('.')) return file.name.toLowerCase().endsWith(t);
    if (t.endsWith('/*')) return file.type.toLowerCase().startsWith(t.slice(0, -1));
    return file.type.toLowerCase() === t;
  });
}

/** Whether a queued file matches `accept`, without taking it */
export function hasQueuedFiles(accept: string): boolean {
  return queued.some((f) => matchesAccept(f, accept));
}

/** Take queued files a file picker with this `accept` can handle (removes them from the queue) */
export function takeQueuedFiles(accept: string, multiple: boolean): File[] {
  const matching = queued.filter((f) => matchesAccept(f, accept));
  if (matching.length === 0) return [];
  const taken = multiple ? matching : matching.slice(0, 1);
  queued = queued.filter((f) => !taken.includes(f));
  return taken;
}
