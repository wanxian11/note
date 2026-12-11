import type { Collection, Folder, Note, Share } from '../types';

export const REMOTE = import.meta.env.VITE_REMOTE === '1';
const API_BASE = (import.meta.env.VITE_API_BASE as string | undefined) || '/api';
const TOKEN_KEY = 'sg.token';

export const API_ORIGIN = (() => {
  try {
    return API_BASE.startsWith('http') ? new URL(API_BASE).origin : '';
  } catch {
    return '';
  }
})();

export function resolveAssetUrl(url: string): string {
  if (!API_ORIGIN || !url.startsWith('/images/')) return url;
  return `${API_ORIGIN}${url}`;
}

export function resolveAssetHtml(html: string): string {
  if (!API_ORIGIN || !html) return html;
  return html.replace(/(<(?:img|video)\b[^>]*?\bsrc=")(\/images\/[^"]*)(")/gi, (_match, head: string, src: string, tail: string) => {
    return `${head}${API_ORIGIN}${src}${tail}`;
  });
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

export interface SyncPayload {
  notes: Note[];
  folders: Folder[];
  collections: Collection[];
  shares: Share[];
}

export function getToken(): string {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token: string): void {
  try {
    localStorage.setItem(TOKEN_KEY, token);
  } catch {
    // ignore storage failures
  }
}

export function clearToken(): void {
  try {
    localStorage.removeItem(TOKEN_KEY);
  } catch {
    // ignore storage failures
  }
}

async function request<T>(path: string, init: RequestInit = {}, timeoutMs = 8000): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body && !(init.body instanceof FormData)) headers.set('content-type', 'application/json');
  const token = getToken();
  if (token) headers.set('authorization', `Bearer ${token}`);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}${path}`, {
        credentials: 'same-origin',
        ...init,
        headers,
        signal: controller.signal,
      });
    } catch (error) {
      if ((error as Error).name === 'AbortError') {
        throw new ApiError(0, '连接云端超时，检查网络或代理后重试');
      }
      throw new ApiError(0, '连不上云端，检查网络或代理后重试');
    }
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new ApiError(response.status, String(data.error || `HTTP ${response.status}`));
    }
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

export type PublicShare = Share | { id: string; published: false };

export const api = {
  remote: REMOTE,
  getToken,
  setToken,
  clearToken,
  me: () => request<{ authenticated: boolean }>('/auth/me'),
  login: async (password: string) => {
    const result = await request<{ ok: true; token: string }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    setToken(result.token);
    return result;
  },
  logout: async () => {
    try {
      await request<{ ok: true }>('/auth/logout', { method: 'POST' });
    } finally {
      clearToken();
    }
  },
  sync: () => request<SyncPayload>('/sync'),
  pushSync: (payload: Partial<SyncPayload>) =>
    request<{ ok: true; count: number }>('/sync', { method: 'POST', body: JSON.stringify(payload) }),
  putShare: (share: Share) =>
    request<{ ok: true }>('/shares', { method: 'POST', body: JSON.stringify({ share }) }),
  unpublishShare: (id: string) => request<{ ok: true }>(`/shares/${id}/unpublish`, { method: 'POST' }),
  deleteFolder: (id: string) => request<{ ok: true }>(`/folders/${id}`, { method: 'DELETE' }),
  deleteNote: (id: string) => request<{ ok: true }>(`/notes/${id}`, { method: 'DELETE' }),
  getPublicShare: (id: string) => request<PublicShare>(`/public/shares/${id}`, {}, 4000),
  getPublicCollection: (id: string) =>
    request<{ collection: Collection; shares: Share[] }>(`/public/collections/${id}`, {}, 4000),
  uploadImage: async (file: Blob, filename: string): Promise<{ url: string }> => {
    const form = new FormData();
    form.append('file', file, filename);
    const headers = new Headers();
    const token = getToken();
    if (token) headers.set('authorization', `Bearer ${token}`);
    const response = await fetch(`${API_BASE}/images`, { method: 'POST', credentials: 'same-origin', headers, body: form });
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) throw new ApiError(response.status, String(data.error || `HTTP ${response.status}`));
    return data as { url: string };
  },
};
