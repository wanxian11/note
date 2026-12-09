export type NoteStatus = 'draft' | 'published';

export type View =
  | { kind: 'all' }
  | { kind: 'drafts' }
  | { kind: 'published' }
  | { kind: 'trash' }
  | { kind: 'folder'; id: string }
  | { kind: 'tag'; tag: string }
  | { kind: 'collection'; id: string };

export interface Note {
  id: string;
  title: string;
  html: string;
  text: string;
  folderId: string | null;
  tags: string[];
  status: NoteStatus;
  shareId: string | null;
  collectionId: string | null;
  summary: string;
  cover: string;
  pinned: 0 | 1;
  createdAt: number;
  updatedAt: number;
  publishedAt: number | null;
  version: number;
  deletedAt: number | null;
  password: string | null;
}

export interface Folder {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  createdAt: number;
}

export interface Collection {
  id: string;
  title: string;
  description: string;
  cover: string;
  createdAt: number;
  updatedAt: number;
}

export interface Share {
  id: string;
  noteId: string | null;
  title: string;
  html: string;
  encoded: string;
  encrypted: boolean;
  collectionId: string | null;
  summary: string;
  cover: string;
  published: boolean;
  createdAt: number;
  updatedAt: number;
  version: number;
  legacy?: boolean;
  staticError?: string;
}

export interface OutboxItem {
  seq?: number;
  entity: 'note' | 'folder' | 'collection' | 'share';
  entityId: string;
  op: 'upsert' | 'delete';
  payload: string;
  createdAt: number;
}

export interface SharePayload {
  v: 1;
  title: string;
  html: string;
  ts: number;
}

export interface LegacyEnc {
  __enc: Uint8Array;
}
