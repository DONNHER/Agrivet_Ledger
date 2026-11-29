import type { ApiResponse } from '../types/domain';
import {
  clearFrontendApiCache,
  getCachedApiResponse,
  getInFlightApiRequest,
  setCachedApiResponse,
  setInFlightApiRequest,
} from './frontendCache';

export class ApiError extends Error {
  status: number;
  errors?: Record<string, string[]>;
  data?: unknown;

  constructor(message: string, status: number, errors?: Record<string, string[]>, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.errors = errors;
    this.data = data;
  }
}

const TOKEN_STORAGE_KEY = 'argivit_auth_token';

let currentToken: string | null | undefined;

export function getStoredToken(): string | null {
  if (currentToken !== undefined) return currentToken;
  try {
    return sessionStorage.getItem(TOKEN_STORAGE_KEY) ?? localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null, remember = true): void {
  if (currentToken !== token) {
    clearFrontendApiCache();
  }
  currentToken = token;
  try {
    sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    localStorage.removeItem(TOKEN_STORAGE_KEY);
    if (token) {
      const storage = remember ? localStorage : sessionStorage;
      storage.setItem(TOKEN_STORAGE_KEY, token);
    }
  } catch {
    // The current tab can still use its in-memory token.
  }
}

export async function apiRequest<T>(
  path: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const token = getStoredToken();
  const method = (options.method || 'GET').toUpperCase();
  const isGet = method === 'GET' && !options.signal;

  if (isGet) {
    const cached = getCachedApiResponse<T>(path, token);
    if (cached) return cached;
    const pending = getInFlightApiRequest<T>(path, token);
    if (pending) return pending;
  }

  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && typeof options.body === 'string') {
    headers.set('Content-Type', 'application/json');
  }
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const exec = (async (): Promise<ApiResponse<T>> => {
    const res = await fetch(`/api/v1${path}`, {
      ...options,
      headers,
    });

    if (res.status === 204) {
      clearFrontendApiCache();
      return {
        success: true,
        message: 'Action completed.',
        data: null as T,
        meta: null,
      };
    }

    let body: ApiResponse<T> & { error?: { code?: string; message?: string; details?: Array<{ field: string; message: string }> } };
    try {
      body = (await res.json()) as ApiResponse<T> & {
        error?: { code?: string; message?: string; details?: Array<{ field: string; message: string }> };
      };
    } catch {
      throw new ApiError('Server returned an unreadable response.', res.status);
    }

    if (!res.ok || !body.success) {
      throw new ApiError(
        body.error?.message || body.message || `Request failed (${res.status})`,
        res.status,
        body.errors,
        body.data
      );
    }

    if (method === 'GET') {
      setCachedApiResponse(path, token, body);
    } else {
      clearFrontendApiCache();
    }

    return body;
  })();

  if (isGet) {
    setInFlightApiRequest(path, token, exec);
  }

  return exec;
}
