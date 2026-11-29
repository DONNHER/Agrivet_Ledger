import { create } from 'zustand';

export type ToastTone = 'success' | 'warning' | 'error' | 'info';

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title?: string;
  message: string;
}

interface ToastState {
  items: ToastItem[];
  push: (tone: ToastTone, message: string, title?: string, durationMs?: number) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
}

const MAX_VISIBLE_SNACKBARS = 6;
const timers = new Map<string, number>();

function clearTimer(id: string) {
  const handle = timers.get(id);
  if (handle !== undefined) {
    window.clearTimeout(handle);
    timers.delete(id);
  }
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (tone, message, title, durationMs) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => {
      const next = [...state.items, { id, tone, title, message }];
      if (next.length > MAX_VISIBLE_SNACKBARS) {
        const overflow = next.slice(0, next.length - MAX_VISIBLE_SNACKBARS);
        for (const dropped of overflow) clearTimer(dropped.id);
        return { items: next.slice(-MAX_VISIBLE_SNACKBARS) };
      }
      return { items: next };
    });

    const timeout = durationMs ?? (tone === 'error' || tone === 'warning' ? 8000 : 6000);
    if (timeout > 0) {
      const handle = window.setTimeout(() => {
        timers.delete(id);
        set((state) => ({ items: state.items.filter((item) => item.id !== id) }));
      }, timeout);
      timers.set(id, handle);
    }
    return id;
  },
  dismiss: (id) => {
    clearTimer(id);
    set((state) => ({ items: state.items.filter((item) => item.id !== id) }));
  },
  clearAll: () => {
    for (const id of timers.keys()) clearTimer(id);
    set({ items: [] });
  },
}));

export const toast = {
  success: (message: string, title?: string, durationMs?: number) =>
    useToastStore.getState().push('success', message, title, durationMs),
  warning: (message: string, title?: string, durationMs?: number) =>
    useToastStore.getState().push('warning', message, title, durationMs),
  error: (message: string, title?: string, durationMs?: number) =>
    useToastStore.getState().push('error', message, title, durationMs),
  info: (message: string, title?: string, durationMs?: number) =>
    useToastStore.getState().push('info', message, title, durationMs),
  feedback: (tone: 'green' | 'amber' | 'red', message: string, title?: string, durationMs?: number) =>
    useToastStore
      .getState()
      .push(tone === 'green' ? 'success' : tone === 'amber' ? 'warning' : 'error', message, title, durationMs),
  dismiss: (id: string) => useToastStore.getState().dismiss(id),
};
