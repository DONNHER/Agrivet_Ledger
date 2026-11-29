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
  push: (tone: ToastTone, message: string, title?: string) => void;
  dismiss: (id: string) => void;
}

export const useToastStore = create<ToastState>((set) => ({
  items: [],
  push: (tone, message, title) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    set((state) => ({ items: [...state.items.slice(-4), { id, tone, title, message }] }));
    window.setTimeout(() => {
      set((state) => ({ items: state.items.filter((item) => item.id !== id) }));
    }, 5000);
  },
  dismiss: (id) => set((state) => ({ items: state.items.filter((item) => item.id !== id) })),
}));

export const toast = {
  success: (message: string, title?: string) => useToastStore.getState().push('success', message, title),
  warning: (message: string, title?: string) => useToastStore.getState().push('warning', message, title),
  error: (message: string, title?: string) => useToastStore.getState().push('error', message, title),
  info: (message: string, title?: string) => useToastStore.getState().push('info', message, title),
};
