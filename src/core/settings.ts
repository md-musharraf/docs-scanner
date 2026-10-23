import { useSyncExternalStore } from 'react';
import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';

export type ThemeMode = 'system' | 'light' | 'dark';

export interface AppSettings {
  theme: ThemeMode;
  haptics: boolean;
  celebrations: boolean;
  favoriteTools: string[];
  recentTools: string[];
  signatureDataUrl: string;
  defaultAuthor: string;
  /** User's own Anthropic API key for the online AI writing assistant (stored only on this device) */
  aiApiKey: string;
  /** Languages used for reading text from scans and photos (OCR) */
  ocrLanguages: string[];
}

const STORAGE_KEY = 'docucraft_settings_v1';
const MAX_RECENT = 6;

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'system',
  haptics: true,
  celebrations: true,
  favoriteTools: ['scan', 'editpdf', 'docedit', 'img2pdf', 'merge', 'sign'],
  recentTools: [],
  signatureDataUrl: '',
  defaultAuthor: '',
  aiApiKey: '',
  ocrLanguages: ['eng'],
};

function loadSettings(): AppSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) };
  } catch {
    // Storage unavailable (private mode) - fall back to defaults
  }
  return { ...DEFAULT_SETTINGS };
}

let current: AppSettings = loadSettings();
const listeners = new Set<() => void>();

export function getSettings(): AppSettings {
  return current;
}

export function updateSettings(patch: Partial<AppSettings>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // Non-fatal: settings persist for this session only
  }
  listeners.forEach((l) => l());
}

export function resetSettings(): void {
  updateSettings({ ...DEFAULT_SETTINGS });
}

export function toggleFavoriteTool(toolId: string): void {
  const favs = current.favoriteTools;
  updateSettings({
    favoriteTools: favs.includes(toolId) ? favs.filter((f) => f !== toolId) : [...favs, toolId],
  });
}

export function recordRecentTool(toolId: string): void {
  const recent = [toolId, ...current.recentTools.filter((t) => t !== toolId)].slice(0, MAX_RECENT);
  updateSettings({ recentTools: recent });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSettings(): AppSettings {
  return useSyncExternalStore(subscribe, getSettings, getSettings);
}

const darkQuery = typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: dark)') : null;

function subscribeSystemTheme(listener: () => void): () => void {
  darkQuery?.addEventListener('change', listener);
  return () => darkQuery?.removeEventListener('change', listener);
}

const getSystemDark = () => !!darkQuery?.matches;

/** Effective theme after resolving "system" against the OS preference */
export function useResolvedTheme(): 'light' | 'dark' {
  const { theme } = useSettings();
  const systemDark = useSyncExternalStore(subscribeSystemTheme, getSystemDark, getSystemDark);
  if (theme === 'system') return systemDark ? 'dark' : 'light';
  return theme;
}

/** Apply a resolved theme to <html data-theme> and the browser chrome color */
export function applyTheme(resolved: 'light' | 'dark'): void {
  document.documentElement.dataset.theme = resolved;
  document.documentElement.classList.toggle('dark', resolved === 'dark');
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', resolved === 'dark' ? '#0f172a' : '#ffffff');
  // Android draws edge-to-edge: status/nav bar icons must contrast with the app header
  if (Capacitor.isNativePlatform()) {
    SystemBars.setStyle({ style: resolved === 'dark' ? SystemBarsStyle.Dark : SystemBarsStyle.Light }).catch(() => {});
  }
}
