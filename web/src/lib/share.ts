import { db } from './db';
import { decode, decodeEncrypted, encode, encodeEncrypted } from './codec';
import { newShareId } from './id';
import { updateNote } from './repo';
import { flushOutbox } from './sync';
import { api, ApiError } from './api';
import {
  deleteStaticShare,
  getGhToken,
  publishStaticCollection,
  publishStaticShare,
  rewriteImagesForStatic,
} from './staticShare';
import type { LegacyEnc, Note, Share, SharePayload } from '../types';

const GH_REPO = 'wanxian11/note';
const GH_BRANCH = 'main';

export function shareUrl(id: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const path = `${base}p/${id}/`.replace(/\/{2,}/g, '/');
  return `${location.origin}${path}`;
}

export function collectionUrl(id: string): string {
  const base = import.meta.env.BASE_URL || '/';
  const path = `${base}c/${id}/`.replace(/\/{2,}/g, '/');
  return `${location.origin}${path}`;
}

function payloadOf(note: Note): SharePayload {
  return {
    v: 1,
    title: note.title || '无标题',
    html: note.html || '<p></p>',
    ts: Date.now(),
  };
}

export interface PublishOptions {
  password?: string;
  collectionId?: string | null;
  summary?: string;
  cover?: string;
}

export async function publishNote(note: Note, options: PublishOptions = {}): Promise<Share> {
  // 发布会推进云端笔记的更新时间。先等正文同步完成，避免迟到的插图被当成旧版本丢弃。
  await flushOutbox(note.id);
  const existing = note.shareId ? await db.shares.get(note.shareId) : undefined;
  const id = note.shareId || newShareId();
  const password = (options.password || '').trim();
  const payload = payloadOf(note);
  let prepared = payload;
  let imageWarning = '';
  if (getGhToken()) {
    try {
      const rewritten = await rewriteImagesForStatic(payload.html);
      prepared = { ...payload, html: rewritten.html };
      if (rewritten.failed) imageWarning = `${rewritten.failed} 张图片没能写进静态页，读者可能看不到`;
    } catch {
      prepared = payload;
    }
  }
  const encoded = password ? await encodeEncrypted(prepared, password) : await encode(prepared);
  const now = Date.now();
  const share: Share = {
    id,
    noteId: note.id,
    title: password ? '加密内容' : payload.title,
    html: password ? '' : prepared.html,
    encoded,
    encrypted: !!password,
    collectionId: options.collectionId ?? note.collectionId ?? null,
    summary: password ? '' : (options.summary ?? note.summary ?? '').trim(),
    cover: password ? '' : (options.cover ?? note.cover ?? ''),
    published: true,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    version: (existing?.version ?? 0) + 1,
    legacy: false,
  };
  if (api.remote) await api.putShare(share);
  await db.shares.put(share);
  await updateNote(note.id, {
    status: 'published',
    shareId: id,
    collectionId: share.collectionId,
    summary: share.summary,
    cover: share.cover,
    publishedAt: note.publishedAt ?? now,
    password: password || null,
  });

  try {
    await publishStaticShare({ share, payload: prepared, password });
    await publishStaticCollection(share.collectionId);
    if (existing?.collectionId && existing.collectionId !== share.collectionId) {
      await publishStaticCollection(existing.collectionId);
    }
  } catch (error) {
    share.staticError = (error as Error).message || '静态页生成失败';
  }
  if (!share.staticError && imageWarning) share.staticError = imageWarning;

  return share;
}

export async function unpublishNote(note: Note): Promise<void> {
  const existing = note.shareId ? await db.shares.get(note.shareId) : undefined;
  if (note.shareId) {
    if (api.remote) await api.unpublishShare(note.shareId);
    if (existing) {
      await db.shares.put({ ...existing, published: false, updatedAt: Date.now(), version: existing.version + 1 });
    }
    if (getGhToken()) {
      try {
        await deleteStaticShare(note.shareId);
        await publishStaticCollection(existing?.collectionId ?? note.collectionId);
      } catch {
        // static cleanup is best effort
      }
    }
  }
  await updateNote(note.id, { status: 'draft' });
}

export async function unlockShare(share: Share, password: string): Promise<SharePayload> {
  const decoded = await decode(share.encoded);
  if (isEncrypted(decoded)) return decodeEncrypted(decoded.__enc, password);
  return decoded;
}

function isEncrypted(value: SharePayload | LegacyEnc): value is LegacyEnc {
  return typeof value === 'object' && value !== null && '__enc' in value;
}

async function fetchJson(url: string, timeoutMs = 4500): Promise<{ e?: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return (await response.json()) as { e?: string };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchLegacyEncoded(id: string): Promise<string | null> {
  const bust = Date.now();
  const sources = [
    `https://raw.githubusercontent.com/${GH_REPO}/${GH_BRANCH}/shares/${id}.json?_=${bust}`,
    `https://cdn.jsdelivr.net/gh/${GH_REPO}@${GH_BRANCH}/shares/${id}.json?_=${bust}`,
  ];
  try {
    return await Promise.any(
      sources.map(async (url) => {
        const json = await fetchJson(url);
        if (!json || typeof json.e !== 'string') throw new Error('empty');
        return json.e;
      }),
    );
  } catch {
    return null;
  }
}

export async function getShare(id: string): Promise<Share | null> {
  if (api.remote) {
    try {
      const remote = await api.getPublicShare(id);
      if ('published' in remote && remote.published === false) {
        return {
          id,
          noteId: null,
          title: '',
          html: '',
          encoded: '',
          encrypted: false,
          collectionId: null,
          summary: '',
          cover: '',
          published: false,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          version: 1,
          legacy: false,
        };
      }
      const share = remote as Share;
      await db.shares.put(share);
      return share;
    } catch (error) {
      if (!(error instanceof ApiError && error.status === 404)) {
        // network failure: fall through to local/legacy copies
      }
    }
  }
  const local = await db.shares.get(id);
  if (local) return local;
  const encoded = await fetchLegacyEncoded(id);
  if (!encoded) return null;
  const decoded = await decode(encoded);
  const now = Date.now();
  const share: Share = isEncrypted(decoded)
    ? {
        id,
        noteId: null,
        title: '加密内容',
        html: '',
        encoded,
        encrypted: true,
        collectionId: null,
        summary: '',
        cover: '',
        published: true,
        createdAt: now,
        updatedAt: now,
        version: 1,
        legacy: true,
      }
    : {
        id,
        noteId: null,
        title: decoded.title || '无标题',
        html: decoded.html || '',
        encoded,
        encrypted: false,
        collectionId: null,
        summary: '',
        cover: '',
        published: true,
        createdAt: decoded.ts || now,
        updatedAt: decoded.ts || now,
        version: 1,
        legacy: true,
      };
  await db.shares.put(share);
  return share;
}

export type HashResult =
  | { kind: 'share'; id: string }
  | { kind: 'payload'; payload: SharePayload }
  | { kind: 'encrypted'; buffer: Uint8Array }
  | { kind: 'none' };

function safeDecodeHash(hash: string): string {
  const raw = hash.replace(/^#/, '');
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function decodeHash(hash: string): Promise<HashResult> {
  const value = safeDecodeHash(hash);
  if (!value) return { kind: 'none' };
  if (value.startsWith('s=')) return { kind: 'share', id: value.slice(2) };
  if (value.startsWith('1.') || value.startsWith('2.')) {
    const decoded = await decode(value);
    if (isEncrypted(decoded)) return { kind: 'encrypted', buffer: decoded.__enc };
    return { kind: 'payload', payload: decoded };
  }
  return { kind: 'none' };
}

export async function sharesInCollection(collectionId: string): Promise<Share[]> {
  if (api.remote) {
    try {
      const data = await api.getPublicCollection(collectionId);
      return data.shares;
    } catch {
      // fall through to the local copy
    }
  }
  const rows = await db.shares.where('collectionId').equals(collectionId).toArray();
  return rows.filter((s) => s.published).sort((a, b) => a.createdAt - b.createdAt);
}
