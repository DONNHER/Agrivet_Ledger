import type { ApiResponse } from '../types/domain';

interface CacheEntry<T = unknown> {
  expiresAt: number;
  value: ApiResponse<T>;
}

const DEFAULT_TTL_MS = 45_000;
const MAX_MEMORY_ENTRIES = 120;
const SESSION_PREFIX = 'argivit_api_cache_v1:';

const BYPASS_PREFIXES = [
  '/auth/',
  '/health',
  '/notifications',
  '/admin/ai/',
  '/sync/',
  '/pos/returns/approvals',
];

const memoryCache = new Map<string, CacheEntry>();
const inFlightRequests = new Map<string, Promise<ApiResponse<unknown>>>();

function isCacheablePath(path: string): boolean {
  return !BYPASS_PREFIXES.some((prefix) => path.startsWith(prefix));
}

function tokenFingerprint(token: string | null): string {
  if (!token) return 'anon';
  let hash = 2166136261;
  for (let i = 0; i < token.length; i++) {
    hash ^= token.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function makeKey(path: string, token: string | null): string {
  return `${tokenFingerprint(token)}:${path}`;
}

export function getCachedApiResponse<T>(path: string, token: string | null): ApiResponse<T> | null {
  if (!isCacheablePath(path)) return null;
  const key = makeKey(path, token);
  const now = Date.now();

  const mem = memoryCache.get(key);
  if (mem) {
    if (mem.expiresAt > now) {
      return mem.value as ApiResponse<T>;
    }
    memoryCache.delete(key);
  }

  try {
    const raw = sessionStorage.getItem(SESSION_PREFIX + key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CacheEntry<T>;
    if (parsed && parsed.expiresAt > now) {
      memoryCache.set(key, parsed as CacheEntry);
      return parsed.value;
    }
    sessionStorage.removeItem(SESSION_PREFIX + key);
  } catch {
    // Ignore storage errors
  }

  return null;
}

export function setCachedApiResponse<T>(
  path: string,
  token: string | null,
  value: ApiResponse<T>,
  ttlMs = DEFAULT_TTL_MS
): void {
  if (!isCacheablePath(path)) return;
  const key = makeKey(path, token);
  const entry: CacheEntry<T> = { expiresAt: Date.now() + ttlMs, value };

  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey) memoryCache.delete(oldestKey);
  }
  memoryCache.set(key, entry as CacheEntry);

  try {
    const serialized = JSON.stringify(entry);
    // Avoid bloating sessionStorage with oversized payloads (>150KB)
    if (serialized.length <= 150_000) {
      sessionStorage.setItem(SESSION_PREFIX + key, serialized);
    }
  } catch {
    // Ignore quota exceeded errors
  }
}

export function getInFlightApiRequest<T>(path: string, token: string | null): Promise<ApiResponse<T>> | null {
  if (!isCacheablePath(path)) return null;
  return (inFlightRequests.get(makeKey(path, token)) as Promise<ApiResponse<T>> | undefined) ?? null;
}

export function setInFlightApiRequest<T>(
  path: string,
  token: string | null,
  promise: Promise<ApiResponse<T>>
): void {
  if (!isCacheablePath(path)) return;
  const key = makeKey(path, token);
  inFlightRequests.set(key, promise as Promise<ApiResponse<unknown>>);
  void promise.finally(() => {
    if (inFlightRequests.get(key) === promise) {
      inFlightRequests.delete(key);
    }
  });
}

export function clearFrontendApiCache(): void {
  memoryCache.clear();
  inFlightRequests.clear();
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const k = sessionStorage.key(i);
      if (k && k.startsWith(SESSION_PREFIX)) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      sessionStorage.removeItem(k);
    }
  } catch {
    // Ignore storage errors
  }
}
