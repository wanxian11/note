import Dexie, { type Table } from 'dexie';
import type { Collection, Folder, Note, OutboxItem, Share } from '../types';

export interface MetaRow {
  key: string;
  value: unknown;
}

export class ShiguangDB extends Dexie {
  notes!: Table<Note, string>;
  folders!: Table<Folder, string>;
  collections!: Table<Collection, string>;
  shares!: Table<Share, string>;
  outbox!: Table<OutboxItem, number>;
  meta!: Table<MetaRow, string>;

  constructor() {
    super('shiguang_v2');
    this.version(1).stores({
      notes: 'id, updatedAt, createdAt, folderId, status, collectionId, deletedAt, pinned, *tags',
      folders: 'id, parentId, order',
      collections: 'id, updatedAt',
      shares: 'id, noteId, updatedAt, collectionId',
      outbox: '++seq, entity, entityId, createdAt',
      meta: 'key',
    });
  }
}

export const db = new ShiguangDB();
