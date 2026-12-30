import { api } from './api';
import { db } from './db';
import { uid } from './id';
import { dataUrlToBlob } from './images';
import { htmlToText } from './repo';
import { pushFolder, pushNote } from './sync';
import type { Note } from '../types';

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] || char);
}

function convertTodoLists(root: Document): void {
  root.querySelectorAll('ul.todo').forEach((ul) => {
    ul.setAttribute('data-type', 'taskList');
    ul.classList.remove('todo');
    Array.from(ul.children).forEach((li) => {
      if (li.tagName !== 'LI') return;
      const checked = li.getAttribute('data-check') === '1' || li.classList.contains('checked');
      const inner = (li as HTMLElement).innerHTML;
      li.setAttribute('data-type', 'taskItem');
      li.setAttribute('data-checked', checked ? 'true' : 'false');
      li.className = checked ? 'checked' : '';
      const hasBlock = /<(p|div|h[1-6]|ul|ol|blockquote|pre|table)[\s>]/i.test(inner);
      li.innerHTML = `<label><input type="checkbox"${checked ? ' checked="checked"' : ''}><span></span></label><div>${
        hasBlock ? inner : `<p>${inner || '<br>'}</p>`
      }</div>`;
    });
  });
}

async function normalizeLegacyHtml(raw: string): Promise<string> {
  if (!raw.trim()) return '';
  if (typeof DOMParser === 'undefined') return raw;
  const doc = new DOMParser().parseFromString(`<body>${raw}</body>`, 'text/html');
  convertTodoLists(doc);

  if (api.remote) {
    const images = Array.from(doc.querySelectorAll('img[src^="data:image/"]')) as HTMLImageElement[];
    for (const img of images) {
      try {
        const blob = dataUrlToBlob(img.src);
        const { url } = await api.uploadImage(blob, 'legacy-image.jpg');
        img.src = url;
      } catch {
        // keep the data URL if the upload fails
      }
    }
  }
  return doc.body.innerHTML;
}

interface LegacyNoteRow {
  local_id?: string;
  title?: string;
  raw_text?: string;
  text?: string;
  folder_id?: string;
  create_time?: number;
  update_time?: number;
  recycle_time?: number;
}

interface LegacyFolderRow {
  guid?: string;
  name?: string;
  create_time?: number;
}

function openLegacyDb(): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') {
      resolve(null);
      return;
    }
    const open = () => {
      const request = indexedDB.open('nearme_note_replica');
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    };
    if (typeof indexedDB.databases === 'function') {
      indexedDB.databases()
        .then((list) => {
          if (list.some((item) => item.name === 'nearme_note_replica')) open();
          else resolve(null);
        })
        .catch(open);
    } else {
      open();
    }
  });
}

function readStore<T>(db: IDBDatabase, store: string): Promise<T[]> {
  return new Promise((resolve) => {
    if (!db.objectStoreNames.contains(store)) {
      resolve([]);
      return;
    }
    const tx = db.transaction(store, 'readonly');
    const request = tx.objectStore(store).getAll();
    request.onsuccess = () => resolve((request.result || []) as T[]);
    request.onerror = () => resolve([]);
  });
}

export async function importLegacyIndexedDB(): Promise<{ imported: number; folders: number; skipped: number }> {
  const legacy = await openLegacyDb();
  if (!legacy) throw new Error('没有找到旧应用的本地数据（需要在 zhixings.net 同域打开）');
  try {
    const folders = await readStore<LegacyFolderRow>(legacy, 'folders');
    const rows = await readStore<LegacyNoteRow>(legacy, 'rich_notes');
    let folderCount = 0;
    for (const folder of folders) {
      if (!folder.guid || !folder.name) continue;
      const existing = await db.folders.get(folder.guid);
      if (existing) continue;
      const importedFolder = {
        id: folder.guid,
        name: folder.name,
        parentId: null,
        order: folderCount + 1,
        createdAt: Number(folder.create_time || Date.now()),
      };
      await db.folders.put(importedFolder);
      await pushFolder(importedFolder);
      folderCount += 1;
    }

    let imported = 0;
    let skipped = 0;
    for (const row of rows) {
      const title = String(row.title || '').trim();
      const rawHtml = String(row.raw_text || '');
      const rawText = String(row.text || '').trim();
      if (!title && !rawHtml.trim() && !rawText) {
        skipped += 1;
        continue;
      }
      const id = row.local_id || uid('n');
      if (await db.notes.get(id)) {
        skipped += 1;
        continue;
      }
      const html = rawHtml.trim() ? await normalizeLegacyHtml(rawHtml) : `<p>${escapeHtml(rawText)}</p>`;
      const now = Date.now();
      const recycle = Number(row.recycle_time || 0);
      const note: Note = {
        id,
        title,
        html,
        text: htmlToText(html),
        folderId: row.folder_id || null,
        tags: [],
        status: 'draft',
        shareId: null,
        collectionId: null,
        summary: '',
        cover: '',
        pinned: 0,
        createdAt: Number(row.create_time || now),
        updatedAt: Number(row.update_time || now),
        publishedAt: null,
        version: 1,
        deletedAt: recycle > 0 ? recycle : null,
        password: null,
      };
      await db.notes.put(note);
      await pushNote(note);
      imported += 1;
    }
    return { imported, folders: folderCount, skipped };
  } finally {
    legacy.close();
  }
}

export async function importLegacyBackup(file: File): Promise<{ imported: number; skipped: number }> {
  const text = await file.text();
  const parsed = JSON.parse(text) as { notes?: unknown[] } | unknown[];
  const rows = Array.isArray(parsed) ? parsed : Array.isArray(parsed.notes) ? parsed.notes : [];
  let imported = 0;
  let skipped = 0;

  for (const item of rows) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const row = item as Record<string, unknown>;
    const title = String(row.title || '').trim();
    const rawHtml = String(row.raw_text || row.html || '');
    const rawText = String(row.text || '').trim();
    if (!title && !rawHtml.trim() && !rawText) {
      skipped += 1;
      continue;
    }

    const html = rawHtml.trim() ? await normalizeLegacyHtml(rawHtml) : `<p>${escapeHtml(rawText)}</p>`;
    const now = Date.now();
    const recycle = Number(row.recycle_time || 0);
    const note: Note = {
      id: uid('n'),
      title,
      html,
      text: htmlToText(html),
      folderId: null,
      tags: [],
      status: 'draft',
      shareId: null,
      collectionId: null,
      summary: '',
      cover: '',
      pinned: 0,
      createdAt: Number(row.create_time || row.createdAt || now),
      updatedAt: Number(row.update_time || row.updatedAt || now),
      publishedAt: null,
      version: 1,
      deletedAt: recycle > 0 ? recycle : null,
      password: null,
    };
    await db.notes.put(note);
    await pushNote(note);
    imported += 1;
  }

  return { imported, skipped };
}
