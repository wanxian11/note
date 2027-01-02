import { api, type SyncPayload } from './api';
import { db } from './db';
import type { Collection, Folder, Note, Share } from '../types';

function sameFolder(a: Folder, b: Folder): boolean {
  return a.name === b.name && a.parentId === b.parentId && a.order === b.order;
}

export async function syncAll(): Promise<void> {
  if (!api.remote) return;
  const remote = await api.sync();
  const [localNotes, localFolders, localCollections, localShares] = await Promise.all([
    db.notes.toArray(),
    db.folders.toArray(),
    db.collections.toArray(),
    db.shares.toArray(),
  ]);

  const push: Partial<SyncPayload> = {};

  const remoteNotes = new Map(remote.notes.map((note) => [note.id, note]));
  const localNotesById = new Map(localNotes.map((note) => [note.id, note]));
  const notesToPush = localNotes.filter((note) => {
    const other = remoteNotes.get(note.id);
    return !other || note.updatedAt > other.updatedAt;
  });
  if (notesToPush.length) push.notes = notesToPush;
  for (const note of remote.notes) {
    const local = localNotesById.get(note.id);
    if (!local) {
      await db.notes.put(note);
    } else if (note.updatedAt > local.updatedAt) {
      await db.notes.put({ ...note, password: local.password ?? null });
    }
  }

  const remoteFolders = new Map(remote.folders.map((folder) => [folder.id, folder]));
  const foldersToPush = localFolders.filter((folder) => {
    const other = remoteFolders.get(folder.id);
    return !other || !sameFolder(folder, other);
  });
  if (foldersToPush.length) push.folders = foldersToPush;
  for (const folder of remote.folders) {
    if (!localFolders.some((local) => local.id === folder.id)) await db.folders.put(folder);
  }

  const remoteCollections = new Map(remote.collections.map((collection) => [collection.id, collection]));
  const collectionsToPush = localCollections.filter((collection) => {
    const other = remoteCollections.get(collection.id);
    return !other || collection.updatedAt > other.updatedAt;
  });
  if (collectionsToPush.length) push.collections = collectionsToPush;
  for (const collection of remote.collections) {
    const local = localCollections.find((item) => item.id === collection.id);
    if (!local || collection.updatedAt > local.updatedAt) await db.collections.put(collection);
  }

  const remoteShares = new Map(remote.shares.map((share) => [share.id, share]));
  const sharesToPush = localShares.filter((share) => {
    const other = remoteShares.get(share.id);
    return !other || share.updatedAt > other.updatedAt;
  });
  if (sharesToPush.length) push.shares = sharesToPush;
  for (const share of remote.shares) {
    const local = localShares.find((item) => item.id === share.id);
    if (!local || share.updatedAt > local.updatedAt) await db.shares.put(share);
  }

  if (push.notes || push.folders || push.collections || push.shares) {
    await api.pushSync(push);
  }
}

const pendingNotes = new Map<string, Promise<void>>();

async function pushNoteOrQueue(note: Note): Promise<void> {
  try {
    await api.pushSync({ notes: [note] });
  } catch {
    await db.outbox.add({
      entity: 'note',
      entityId: note.id,
      op: 'upsert',
      payload: JSON.stringify(note),
      createdAt: Date.now(),
    });
  }
}

export async function pushNote(note: Note): Promise<void> {
  if (!api.remote) return;
  const request = pushNoteOrQueue(note);
  pendingNotes.set(note.id, request);
  try {
    await request;
  } finally {
    if (pendingNotes.get(note.id) === request) pendingNotes.delete(note.id);
  }
}

export async function pushFolder(folder: Folder): Promise<void> {
  if (!api.remote) return;
  try {
    await api.pushSync({ folders: [folder] });
  } catch {
    await db.outbox.add({
      entity: 'folder',
      entityId: folder.id,
      op: 'upsert',
      payload: JSON.stringify(folder),
      createdAt: Date.now(),
    });
  }
}

export async function pushCollection(collection: Collection): Promise<void> {
  if (!api.remote) return;
  try {
    await api.pushSync({ collections: [collection] });
  } catch {
    await db.outbox.add({
      entity: 'collection',
      entityId: collection.id,
      op: 'upsert',
      payload: JSON.stringify(collection),
      createdAt: Date.now(),
    });
  }
}

export async function flushOutbox(noteId?: string): Promise<void> {
  if (!api.remote) return;
  if (noteId) await pendingNotes.get(noteId);
  const items = noteId
    ? await db.outbox.where('entityId').equals(noteId).and((item) => item.entity === 'note').toArray()
    : await db.outbox.toArray();
  if (!items.length) return;
  const payload: SyncPayload = { notes: [], folders: [], collections: [], shares: [] };
  for (const item of items) {
    try {
      const value = JSON.parse(item.payload);
      if (item.entity === 'note') payload.notes.push(value as Note);
      if (item.entity === 'folder') payload.folders.push(value as Folder);
      if (item.entity === 'collection') payload.collections.push(value as Collection);
      if (item.entity === 'share') payload.shares.push(value as Share);
    } catch {
      // drop malformed outbox entries
    }
  }
  await api.pushSync(payload);
  await db.outbox.bulkDelete(items.map((item) => item.seq!).filter(Boolean));
}
