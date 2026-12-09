import { db } from './db';
import { uid } from './id';
import type { Collection, Folder, Note } from '../types';

export function htmlToText(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  return (doc.body.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
}

function makeNote(patch: Partial<Note> = {}): Note {
  const now = Date.now();
  return {
    id: uid('n'),
    title: '',
    html: '',
    text: '',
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

const WELCOME_HTML = `
<p>这是一个本地优先的写作空间：先写在浏览器里，联网后再同步。没有账号，没有广告，只有一张纸。</p>
<h2>你可以用它做什么</h2>
<ul>
  <li>写图文教程、项目介绍和项目解析</li>
  <li>用两层文件夹、标签和搜索管理资料</li>
  <li>把笔记发布成固定链接，读者不需要登录</li>
</ul>
<h2>发布前的小清单</h2>
<ul data-type="taskList">
  <li data-type="taskItem" data-checked="true"><label><input type="checkbox" checked="checked"><span></span></label><div><p>写一个清楚的标题</p></div></li>
  <li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>补一张示意图</p></div></li>
  <li data-type="taskItem" data-checked="false"><label><input type="checkbox"><span></span></label><div><p>选一个文集，点发布</p></div></li>
</ul>
<h2>代码块也能用</h2>
<pre><code class="language-ts">const note = await db.notes.get(id);</code></pre>
<blockquote><p>写作是把散落的想法，收进一张纸里。</p></blockquote>
`;

const TEMPLATE_HTML = `
<p>用一个固定骨架，把项目讲清楚。下面这份骨架可以直接复制到新笔记里。</p>
<h2>它解决什么问题</h2>
<p>一句话说明目标用户和痛点，不要先讲技术。</p>
<h2>核心结构</h2>
<ul>
  <li>入口：用户从哪里进来</li>
  <li>数据流：内容如何流动</li>
  <li>边界：哪些事情明确不做</li>
</ul>
<h2>关键取舍</h2>
<table>
  <tbody>
    <tr><th>选择</th><th>原因</th><th>代价</th></tr>
    <tr><td>本地优先</td><td>离线也能写</td><td>要处理同步冲突</td></tr>
    <tr><td>静态发布</td><td>读者打开快</td><td>发布时要生成快照</td></tr>
  </tbody>
</table>
<h2>下一步</h2>
<p>列出三个可以验证的动作，而不是三个愿望。</p>
`;

const NOTES_HTML = `
<p>资料库不追求多，追求找得到。先定两层文件夹，再用标签做跨类标记。</p>
<h2>文件夹负责“放在哪里”</h2>
<ul>
  <li>项目 → 教程</li>
  <li>项目 → 复盘</li>
  <li>资料 → 素材</li>
</ul>
<h2>标签负责“是什么”</h2>
<p>例如：<code>教程</code>、<code>项目解析</code>、<code>清单</code>、<code>待整理</code>。</p>
<blockquote><p>如果一个东西三个月都不会再打开，它就不该留在首页。</p></blockquote>
`;

let seedPromise: Promise<void> | null = null;

export function ensureSeed(): Promise<void> {
  if (!seedPromise) {
    seedPromise = seedOnce().catch((error) => {
      seedPromise = null;
      throw error;
    });
  }
  return seedPromise;
}

async function seedOnce(): Promise<void> {
  await db.transaction('rw', db.folders, db.collections, db.notes, db.meta, async () => {
    const seeded = await db.meta.get('seeded');
    if (seeded) return;
    const count = await db.notes.count();
    if (count > 0) {
      await db.meta.put({ key: 'seeded', value: true });
      return;
    }
    const now = Date.now();
    const project: Folder = { id: uid('f'), name: '项目', parentId: null, order: 1, createdAt: now };
    const tutorial: Folder = { id: uid('f'), name: '教程', parentId: project.id, order: 1, createdAt: now };
    const material: Folder = { id: uid('f'), name: '资料', parentId: null, order: 2, createdAt: now };
    const guide: Collection = {
      id: uid('c'),
      title: '使用指南',
      description: '从一张空白便签到一条可以发出去的链接。',
      cover: '',
      createdAt: now,
      updatedAt: now,
    };
    const projectCollection: Collection = {
      id: uid('c'),
      title: '项目解析',
      description: '把项目的目标、结构和取舍讲清楚。',
      cover: '',
      createdAt: now,
      updatedAt: now,
    };
    const welcome = makeNote({
      title: '欢迎来到拾光笔记',
      html: WELCOME_HTML,
      text: htmlToText(WELCOME_HTML),
      folderId: material.id,
      tags: ['指南', '拾光'],
      collectionId: guide.id,
    });
    const template = makeNote({
      title: '项目解析模板',
      html: TEMPLATE_HTML,
      text: htmlToText(TEMPLATE_HTML),
      folderId: project.id,
      tags: ['模板', '项目解析'],
      collectionId: projectCollection.id,
    });
    const notes = makeNote({
      title: '资料库怎么放',
      html: NOTES_HTML,
      text: htmlToText(NOTES_HTML),
      folderId: tutorial.id,
      tags: ['资料库', '方法'],
    });
    await db.folders.bulkAdd([project, tutorial, material]);
    await db.collections.bulkAdd([guide, projectCollection]);
    await db.notes.bulkAdd([welcome, template, notes]);
    await db.meta.put({ key: 'seeded', value: true });
  });
}

export async function createNote(patch: Partial<Note> = {}): Promise<Note> {
  const note = makeNote(patch);
  await db.notes.add(note);
  return note;
}

export async function updateNote(id: string, patch: Partial<Note>): Promise<Note | null> {
  const current = await db.notes.get(id);
  if (!current) return null;
  const next: Note = {
    ...current,
    ...patch,
    updatedAt: Date.now(),
    version: current.version + 1,
  };
  if (patch.html !== undefined) next.text = htmlToText(patch.html);
  await db.notes.put(next);
  return next;
}

export async function trashNote(id: string): Promise<void> {
  await updateNote(id, { deletedAt: Date.now() });
}

export async function restoreNote(id: string): Promise<void> {
  await updateNote(id, { deletedAt: null });
}

export async function purgeNote(id: string): Promise<void> {
  await db.notes.delete(id);
}

export async function emptyTrash(): Promise<number> {
  const rows = await db.notes.filter((n) => !!n.deletedAt).toArray();
  await db.notes.bulkDelete(rows.map((n) => n.id));
  return rows.length;
}

export async function createFolder(name: string, parentId: string | null = null): Promise<Folder> {
  const siblings = await db.folders.filter((folder) => folder.parentId === parentId).toArray();
  const folder: Folder = { id: uid('f'), name, parentId, order: siblings.length + 1, createdAt: Date.now() };
  await db.folders.add(folder);
  return folder;
}

export async function renameFolder(id: string, name: string): Promise<void> {
  await db.folders.update(id, { name });
}

export async function deleteFolder(id: string): Promise<void> {
  await db.transaction('rw', db.folders, db.notes, async () => {
    const children = await db.folders.where('parentId').equals(id).toArray();
    const ids = [id, ...children.map((f) => f.id)];
    await db.folders.bulkDelete(ids);
    await db.notes.where('folderId').anyOf(ids).modify({ folderId: null });
  });
}

export async function createCollection(title: string, description = ''): Promise<Collection> {
  const now = Date.now();
  const collection: Collection = { id: uid('c'), title, description, cover: '', createdAt: now, updatedAt: now };
  await db.collections.add(collection);
  return collection;
}

export async function updateCollection(id: string, patch: Partial<Collection>): Promise<void> {
  await db.collections.update(id, { ...patch, updatedAt: Date.now() });
}

export async function deleteCollection(id: string): Promise<void> {
  await db.transaction('rw', db.collections, db.notes, db.shares, async () => {
    await db.notes.where('collectionId').equals(id).modify({ collectionId: null });
    await db.shares.where('collectionId').equals(id).modify({ collectionId: null });
    await db.collections.delete(id);
  });
}

export function collectTags(notes: Note[]): { tag: string; count: number }[] {
  const map = new Map<string, number>();
  notes.forEach((note) => {
    note.tags.forEach((tag) => {
      const key = tag.trim();
      if (!key) return;
      map.set(key, (map.get(key) || 0) + 1);
    });
  });
  return Array.from(map.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));
}
