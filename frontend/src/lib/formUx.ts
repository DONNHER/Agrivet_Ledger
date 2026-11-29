import { useEffect, useState } from 'react';

export function useUnsavedChangesWarning(isDirty: boolean) {
  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);
}

export function useFormDraft<T extends Record<string, unknown>>(
  storageKey: string,
  values: T,
  enabled: boolean
): {
  savedDraft: T | null;
  clearDraft: () => void;
} {
  const [savedDraft, setSavedDraft] = useState<T | null>(() => {
    if (!enabled) return null;
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? (JSON.parse(raw) as T) : null;
    } catch {
      return null;
    }
  });

  useEffect(() => {
    if (!enabled) return;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem(storageKey, JSON.stringify(values));
      } catch {
        // Ignore quota errors
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [storageKey, values, enabled]);

  function clearDraft() {
    try {
      localStorage.removeItem(storageKey);
    } catch {
      // ignore
    }
    setSavedDraft(null);
  }

  return { savedDraft, clearDraft };
}

export async function validateImageFile(
  file: File,
  opts: { maxBytes?: number; maxWidth?: number; maxHeight?: number; allowedTypes?: string[] } = {}
): Promise<{ valid: boolean; error?: string; dataUrl?: string }> {
  const maxBytes = opts.maxBytes ?? 1_500_000;
  const maxWidth = opts.maxWidth ?? 2048;
  const maxHeight = opts.maxHeight ?? 2048;
  const allowed = opts.allowedTypes ?? ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'];

  if (!allowed.includes(file.type)) {
    return { valid: false, error: `Unsupported file type (${file.type || 'unknown'}). Allowed: PNG, JPG, WEBP, SVG.` };
  }
  if (file.size > maxBytes) {
    return { valid: false, error: `File exceeds ${(maxBytes / 1_000_000).toFixed(1)} MB limit.` };
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read file.'));
    reader.readAsDataURL(file);
  });

  if (file.type !== 'image/svg+xml') {
    const dims = await new Promise<{ w: number; h: number }>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.width, h: img.height });
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.src = dataUrl;
    });
    if (dims.w > maxWidth || dims.h > maxHeight) {
      return {
        valid: false,
        error: `Image dimensions (${dims.w}×${dims.h}px) exceed max ${maxWidth}×${maxHeight}px.`,
      };
    }
  }

  return { valid: true, dataUrl };
}
