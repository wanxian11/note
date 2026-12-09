import MiniSearch from 'minisearch';
import type { Note } from '../types';

interface SearchDoc {
  id: string;
  title: string;
  text: string;
  tags: string;
}

function tokenize(text: string): string[] {
  const lower = (text || '').toLowerCase();
  const latin = lower.match(/[a-z0-9_]+/g) ?? [];
  const runs = lower.match(/[\u3400-\u9fff]+/g) ?? [];
  const cjk: string[] = [];
  runs.forEach((run) => {
    if (run.length === 1) {
      cjk.push(run);
      return;
    }
    for (let i = 0; i < run.length; i++) {
      cjk.push(run[i]);
      if (i < run.length - 1) cjk.push(run.slice(i, i + 2));
    }
  });
  return [...latin, ...cjk];
}

export function buildSearchIndex(notes: Note[]): MiniSearch<SearchDoc> {
  const mini = new MiniSearch<SearchDoc>({
    fields: ['title', 'text', 'tags'],
    storeFields: ['id'],
    idField: 'id',
    tokenize,
    searchOptions: {
      tokenize,
      boost: { title: 2.4, tags: 1.8 },
      prefix: true,
      fuzzy: 0.2,
    },
  });
  mini.addAll(
    notes.map((note) => ({
      id: note.id,
      title: note.title || '',
      text: note.text || '',
      tags: note.tags.join(' '),
    })),
  );
  return mini;
}

export function searchIds(index: MiniSearch<SearchDoc>, keyword: string): string[] {
  const query = keyword.trim();
  if (!query) return [];
  return index.search(query).map((hit) => String(hit.id));
}
