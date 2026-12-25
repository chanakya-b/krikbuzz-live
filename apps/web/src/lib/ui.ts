import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

export interface Toast { id: number; tone: 'success' | 'error' | 'info'; text: string }
let nextId = 1;
export const useToasts = create<{ toasts: Toast[]; dismiss: (id: number) => void }>((set) => ({
  toasts: [],
  dismiss: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
export function toast(text: string, tone: Toast['tone'] = 'info') {
  const id = nextId++;
  useToasts.setState((s) => ({ toasts: [...s.toasts.slice(-2), { id, tone, text }] }));
  setTimeout(() => useToasts.getState().dismiss(id), tone === 'error' ? 6000 : 4000);
}

export type Theme = 'light' | 'dark';
const listeners = new Set<() => void>();
export function setTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem('kb-theme', theme); } catch { /* private browsing: applies to this page only */ }
  listeners.forEach((l) => l());
}
export const useTheme = (): Theme | null =>
  useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => document.documentElement.dataset.theme as Theme,
    () => null,
  );
export const useMedia = (query: string) =>
  useSyncExternalStore(
    (l) => { const m = matchMedia(query); m.addEventListener('change', l); return () => m.removeEventListener('change', l); },
    () => matchMedia(query).matches,
    () => false,
  );
