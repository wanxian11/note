import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { FileText, Plus } from 'lucide-react';
import { db } from '../lib/db';
import {
  createCollection,
  createFolder,
  createNote,
  deleteFolder,
  ensureSeed,
  purgeNote,
  renameFolder,
  restoreNote,
  trashNote,
  updateNote,
} from '../lib/repo';
import { buildSearchIndex, searchIds } from '../lib/search';
import { unpublishNote } from '../lib/share';
import { api } from '../lib/api';
import { pushCollection, pushFolder, pushNote } from '../lib/sync';
import { importLegacyBackup, importLegacyIndexedDB } from '../lib/legacyImport';
import type { Collection, Folder, Note, View } from '../types';
import { Sidebar } from '../components/Sidebar';
import { NoteList } from '../components/NoteList';
import { PublishSheet } from '../components/PublishSheet';
import { useToast } from '../components/Toast';

const NoteEditor = lazy(() => import('../editor/NoteEditor').then((module) => ({ default: module.NoteEditor })));

export function Workspace() {
  const toast = useToast();
  const notes = useLiveQuery(() => db.notes.toArray(), [], [] as Note[]);
  const folders = useLiveQuery(() => db.folders.toArray(), [], [] as Folder[]);
  const collections = useLiveQuery(() => db.collections.toArray(), [], [] as Collection[]);

  const [view, setView] = useState<View>({ kind: 'all' });
  const [keyword, setKeyword] = useState('');
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [mobileEditor, setMobileEditor] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [publishOpen, setPublishOpen] = useState(false);
  const creatingRef = useRef(false);
  const importRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!api.remote) void ensureSeed();
  }, []);

  const activeNotes = useMemo(() => notes.filter((note) => !note.deletedAt), [notes]);
  const trashNotes = useMemo(() => notes.filter((note) => !!note.deletedAt), [notes]);

  const viewNotes = useMemo(() => {
    switch (view.kind) {
      case 'all':
        return activeNotes;
      case 'drafts':
        return activeNotes.filter((note) => note.status === 'draft');
      case 'published':
        return activeNotes.filter((note) => note.status === 'published');
      case 'trash':
        return trashNotes;
      case 'folder': {
        const ids = new Set([view.id, ...folders.filter((folder) => folder.parentId === view.id).map((folder) => folder.id)]);
        return activeNotes.filter((note) => note.folderId && ids.has(note.folderId));
      }
      case 'tag':
        return activeNotes.filter((note) => note.tags.includes(view.tag));
      case 'collection':
        return activeNotes.filter((note) => note.collectionId === view.id);
      default:
        return activeNotes;
    }
  }, [view, activeNotes, trashNotes, folders]);

  const searchIndex = useMemo(() => buildSearchIndex(viewNotes), [viewNotes]);

  const filteredNotes = useMemo(() => {
    let list = viewNotes;
    if (keyword.trim()) {
      const ids = searchIds(searchIndex, keyword);
      const byId = new Map(viewNotes.map((note) => [note.id, note]));
      list = ids.map((id) => byId.get(id)).filter((note): note is Note => !!note);
    }
    return [...list].sort((a, b) => b.pinned - a.pinned || b.updatedAt - a.updatedAt);
  }, [viewNotes, keyword, searchIndex]);

  const currentNote = notes.find((note) => note.id === currentId) || null;

  useEffect(() => {
    if (currentId && filteredNotes.some((note) => note.id === currentId)) return;
    const desktop = typeof window !== 'undefined' && window.matchMedia('(min-width: 861px)').matches;
    if (desktop && filteredNotes[0]) {
      setCurrentId(filteredNotes[0].id);
    } else if (desktop && !filteredNotes[0]) {
      setCurrentId(null);
    }
  }, [filteredNotes, currentId]);

  useEffect(() => {
    if (!currentNote && mobileEditor) setMobileEditor(false);
  }, [currentNote, mobileEditor]);

  const viewTitle = useMemo(() => {
    switch (view.kind) {
      case 'all':
        return '全部笔记';
      case 'drafts':
        return '草稿';
      case 'published':
        return '已发布';
      case 'trash':
        return '回收站';
      case 'folder':
        return folders.find((folder) => folder.id === view.id)?.name || '文件夹';
      case 'tag':
        return `#${view.tag}`;
      case 'collection':
        return collections.find((collection) => collection.id === view.id)?.title || '文集';
      default:
        return '笔记';
    }
  }, [view, folders, collections]);

  const handleSelectView = (next: View) => {
    setView(next);
    setKeyword('');
    setSidebarOpen(false);
    setMobileEditor(false);
    setCurrentId(null);
  };

  const handleNewNote = useCallback(async () => {
    if (creatingRef.current) return;
    creatingRef.current = true;
    try {
      const note = await createNote({
        folderId: view.kind === 'folder' ? view.id : null,
        collectionId: view.kind === 'collection' ? view.id : null,
        tags: view.kind === 'tag' ? [view.tag] : [],
      });
      setView({ kind: 'all' });
      setKeyword('');
      setCurrentId(note.id);
      setMobileEditor(true);
      void pushNote(note);
    } finally {
      creatingRef.current = false;
    }
  }, [view]);

  const handleSave = useCallback(async (id: string, patch: Partial<Note>) => {
    const saved = await updateNote(id, patch);
    if (saved) void pushNote(saved);
  }, []);

  const handleTrash = useCallback(async (id: string) => {
    const latest = await db.notes.get(id);
    if (latest?.status === 'published') await unpublishNote(latest);
    await trashNote(id);
    const trashed = await db.notes.get(id);
    if (trashed) void pushNote(trashed);
    setCurrentId(null);
    setMobileEditor(false);
    toast(latest?.status === 'published' ? '已取消发布并移入回收站' : '已移入回收站');
  }, [toast]);

  const handleRestore = useCallback(async (id: string) => {
    await restoreNote(id);
    const restored = await db.notes.get(id);
    if (restored) void pushNote(restored);
    setView({ kind: 'all' });
    setCurrentId(id);
    setMobileEditor(true);
    toast('已恢复');
  }, [toast]);

  const handlePurge = useCallback(async (id: string) => {
    if (!window.confirm('彻底删除这条笔记？删除后无法恢复。')) return;
    await purgeNote(id);
    if (api.remote) void api.deleteNote(id).catch(() => {});
    setCurrentId(null);
    setMobileEditor(false);
    toast('已彻底删除');
  }, [toast]);

  const handleNewFolder = async (parentId: string | null) => {
    const name = window.prompt(parentId ? '子文件夹名称' : '文件夹名称');
    if (!name || !name.trim()) return;
    const folder = await createFolder(name.trim(), parentId);
    void pushFolder(folder);
    toast('文件夹已创建');
  };

  const handleRenameFolder = async (folder: Folder) => {
    const name = window.prompt('重命名文件夹', folder.name);
    if (!name || !name.trim()) return;
    await renameFolder(folder.id, name.trim());
    const updated = await db.folders.get(folder.id);
    if (updated) void pushFolder(updated);
    toast('已重命名');
  };

  const handleDeleteFolder = async (folder: Folder) => {
    if (!window.confirm(`删除文件夹「${folder.name}」？里面的笔记会移到未分类。`)) return;
    await deleteFolder(folder.id);
    if (api.remote) void api.deleteFolder(folder.id).catch(() => {});
    if (view.kind === 'folder' && view.id === folder.id) setView({ kind: 'all' });
    toast('文件夹已删除');
  };

  const handleNewCollection = async () => {
    const title = window.prompt('文集名称');
    if (!title || !title.trim()) return;
    const collection = await createCollection(title.trim());
    void pushCollection(collection);
    toast('文集已创建');
  };

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    try {
      const result = await importLegacyBackup(file);
      toast(`已导入 ${result.imported} 条${result.skipped ? `，跳过 ${result.skipped} 条空记录` : ''}`);
    } catch (error) {
      toast(`导入失败：${(error as Error).message || '文件格式不正确'}`);
    }
  };

  const handleImportLegacy = async () => {
    try {
      const result = await importLegacyIndexedDB();
      toast(
        `已从旧应用导入 ${result.imported} 条、${result.folders} 个文件夹${
          result.skipped ? `，跳过 ${result.skipped} 条` : ''
        }`,
      );
    } catch (error) {
      toast((error as Error).message || '没有找到旧应用数据');
    }
  };

  return (
    <div className={`app-shell${mobileEditor ? ' mobile-editor' : ''}${sidebarOpen ? ' sidebar-open' : ''}`}>
      <Sidebar
        notes={notes}
        folders={folders}
        collections={collections}
        view={view}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
        onSelectView={handleSelectView}
        onNewNote={handleNewNote}
        onNewFolder={handleNewFolder}
        onNewCollection={handleNewCollection}
        onRenameFolder={handleRenameFolder}
        onDeleteFolder={handleDeleteFolder}
        onImport={() => importRef.current?.click()}
        onImportLegacy={handleImportLegacy}
      />
      <input
        ref={importRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={handleImport}
      />
      {sidebarOpen && <div className="sidebar-backdrop" onClick={() => setSidebarOpen(false)} />}

      <NoteList
        notes={filteredNotes}
        currentId={currentId}
        title={viewTitle}
        keyword={keyword}
        trash={view.kind === 'trash'}
        onKeyword={setKeyword}
        onSelect={(id) => {
          setCurrentId(id);
          setMobileEditor(true);
        }}
        onNew={handleNewNote}
        onOpenSidebar={() => setSidebarOpen(true)}
      />

      {currentNote ? (
        <Suspense
          fallback={
            <section className="editor-pane empty-editor">
              <div className="empty-editor-inner">
                <p>编辑器加载中…</p>
              </div>
            </section>
          }
        >
          <NoteEditor
            key={currentNote.id}
            note={currentNote}
            folders={folders}
            showBack={mobileEditor}
            onBack={() => setMobileEditor(false)}
            onSave={handleSave}
            onTrash={handleTrash}
            onRestore={handleRestore}
            onPurge={handlePurge}
            onPublish={() => setPublishOpen(true)}
          />
        </Suspense>
      ) : (
        <section className="editor-pane empty-editor">
          <div className="empty-editor-inner">
            <div className="empty-glyph">
              <FileText size={26} />
            </div>
            <h2>选一条笔记，或者新建一条</h2>
            <p>写作、整理、发布，都在这一张纸上。</p>
            <button type="button" className="btn primary" onClick={handleNewNote}>
              <Plus size={16} /> 新建笔记
            </button>
          </div>
        </section>
      )}

      <PublishSheet
        open={publishOpen}
        onOpenChange={setPublishOpen}
        note={currentNote}
        collections={collections}
      />
    </div>
  );
}
