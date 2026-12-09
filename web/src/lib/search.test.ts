import { describe, expect, it } from 'vitest';
import { buildSearchIndex, searchIds } from './search';
import type { Note } from '../types';

function note(patch: Partial<Note> & Pick<Note, 'id' | 'title' | 'text'>): Note {
  const now = Date.now();
  return {
    html: '',
    folderId: null,
    tags: [],
    status: 'draft',
    shareId: null,
    collectionId: null,
    summary: '',
    cover: '',
    pinned: 0,
    createdAt: now,
    updatedAt: now,
    publishedAt: null,
    version: 1,
    deletedAt: null,
    password: null,
    ...patch,
  };
}

const notes: Note[] = [
  note({ id: '1', title: '项目解析模板', text: '用一个固定骨架把项目讲清楚', tags: ['模板'] }),
  note({ id: '2', title: 'TypeScript 配置', text: 'tsconfig 与 strict 模式', tags: ['开发'] }),
  note({ id: '3', title: '资料库怎么放', text: '两层文件夹和标签的用法', tags: ['资料库', '方法'] }),
];

describe('search', () => {
  it('finds Chinese terms in titles and bodies', () => {
    const index = buildSearchIndex(notes);
    expect(searchIds(index, '项目')).toContain('1');
    expect(searchIds(index, '文件夹')).toContain('3');
  });

  it('finds Latin terms and tags', () => {
    const index = buildSearchIndex(notes);
    expect(searchIds(index, 'typescript')).toContain('2');
    expect(searchIds(index, '资料库')).toContain('3');
  });

  it('returns nothing for an empty query', () => {
    const index = buildSearchIndex(notes);
    expect(searchIds(index, '   ')).toEqual([]);
  });
});
