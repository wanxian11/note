import { useState, type ReactNode } from 'react';
import {
  BookOpen,
  Database,
  FileText,
  Folder as FolderIcon,
  HardDrive,
  MoreHorizontal,
  PenLine,
  Plus,
  Send,
  Tag as TagIcon,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Collection, Folder, Note, View } from '../types';
import { collectTags } from '../lib/repo';

interface SidebarProps {
  notes: Note[];
  folders: Folder[];
  collections: Collection[];
  view: View;
  open: boolean;
  onClose: () => void;
  onSelectView: (view: View) => void;
  onNewNote: () => void;
  onNewFolder: (parentId: string | null) => void;
  onNewCollection: () => void;
  onRenameFolder: (folder: Folder) => void;
  onDeleteFolder: (folder: Folder) => void;
  onImport: () => void;
  onImportLegacy: () => void;
}

function viewIs(view: View, kind: View['kind'], id?: string): boolean {
  if (view.kind !== kind) return false;
  if (id === undefined) return true;
  if (view.kind === 'folder' || view.kind === 'collection') return view.id === id;
  if (view.kind === 'tag') return view.tag === id;
  return true;
}

interface SideItemProps {
  active: boolean;
  count?: number;
  icon: ReactNode;
  label: string;
  onClick: () => void;
}

function SideItem({ active, count, icon, label, onClick }: SideItemProps) {
  return (
    <button type="button" className={`side-item${active ? ' active' : ''}`} onClick={onClick}>
      <span className="side-item-icon">{icon}</span>
      <span className="side-item-label">{label}</span>
      {typeof count === 'number' && <span className="side-count">{count}</span>}
    </button>
  );
}

export function Sidebar({
  notes,
  folders,
  collections,
  view,
  open,
  onClose,
  onSelectView,
  onNewNote,
  onNewFolder,
  onNewCollection,
  onRenameFolder,
  onDeleteFolder,
  onImport,
  onImportLegacy,
}: SidebarProps) {
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const active = notes.filter((note) => !note.deletedAt);
  const trash = notes.filter((note) => !!note.deletedAt);
  const tags = collectTags(active);
  const roots = folders.filter((folder) => !folder.parentId).sort((a, b) => a.order - b.order);

  const folderCount = (folder: Folder, includeChildren: boolean) => {
    const ids = new Set([folder.id]);
    if (includeChildren) {
      folders
        .filter((child) => child.parentId === folder.id)
        .forEach((child) => ids.add(child.id));
    }
    return active.filter((note) => note.folderId && ids.has(note.folderId)).length;
  };

  const collectionCount = (collection: Collection) =>
    active.filter((note) => note.collectionId === collection.id && note.status === 'published').length;

  return (
    <aside className={`sidebar${open ? ' open' : ''}`}>
      <div className="brand">
        <div className="brand-mark">拾</div>
        <div className="brand-text">
          <strong>拾光笔记</strong>
          <span>本地优先的写作台</span>
        </div>
        <button type="button" className="icon-btn sidebar-close" onClick={onClose} aria-label="关闭侧栏">
          <X size={18} />
        </button>
      </div>

      <button type="button" className="new-note-btn" onClick={onNewNote}>
        <PenLine size={17} />
        新建笔记
      </button>

      <nav className="side-nav" aria-label="笔记视图">
        <SideItem
          active={viewIs(view, 'all')}
          count={active.length}
          icon={<FileText size={16} />}
          label="全部笔记"
          onClick={() => onSelectView({ kind: 'all' })}
        />
        <SideItem
          active={viewIs(view, 'drafts')}
          count={active.filter((note) => note.status === 'draft').length}
          icon={<PenLine size={16} />}
          label="草稿"
          onClick={() => onSelectView({ kind: 'drafts' })}
        />
        <SideItem
          active={viewIs(view, 'published')}
          count={active.filter((note) => note.status === 'published').length}
          icon={<Send size={16} />}
          label="已发布"
          onClick={() => onSelectView({ kind: 'published' })}
        />
        <SideItem
          active={viewIs(view, 'trash')}
          count={trash.length}
          icon={<Trash2 size={16} />}
          label="回收站"
          onClick={() => onSelectView({ kind: 'trash' })}
        />
      </nav>

      <div className="side-section">
        <div className="side-section-head">
          <span>文件夹</span>
          <button type="button" className="mini-action" title="新建文件夹" onClick={() => onNewFolder(null)}>
            <Plus size={13} />
          </button>
        </div>
        {roots.length === 0 && <div className="side-empty">还没有文件夹</div>}
        {roots.map((folder) => {
          const children = folders
            .filter((child) => child.parentId === folder.id)
            .sort((a, b) => a.order - b.order);
          const isActive = viewIs(view, 'folder', folder.id);
          return (
            <div key={folder.id} className="side-folder">
              <div className={`side-folder-row${isActive ? ' active' : ''}`}>
                <button type="button" className="side-folder-main" onClick={() => onSelectView({ kind: 'folder', id: folder.id })}>
                  <FolderIcon size={15} />
                  <span>{folder.name}</span>
                  <span className="side-count">{folderCount(folder, true)}</span>
                </button>
                <button
                  type="button"
                  className="mini-action"
                  title="新建子文件夹"
                  onClick={() => onNewFolder(folder.id)}
                >
                  <Plus size={12} />
                </button>
                <button
                  type="button"
                  className="mini-action"
                  title="文件夹操作"
                  onClick={() => setMenuFor(menuFor === folder.id ? null : folder.id)}
                >
                  <MoreHorizontal size={13} />
                </button>
                {menuFor === folder.id && (
                  <div className="folder-menu">
                    <button
                      type="button"
                      onClick={() => {
                        setMenuFor(null);
                        onRenameFolder(folder);
                      }}
                    >
                      重命名
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        setMenuFor(null);
                        onDeleteFolder(folder);
                      }}
                    >
                      删除
                    </button>
                  </div>
                )}
              </div>
              {children.map((child) => (
                <div
                  key={child.id}
                  className={`side-folder-row child${viewIs(view, 'folder', child.id) ? ' active' : ''}`}
                >
                  <button
                    type="button"
                    className="side-folder-main"
                    onClick={() => onSelectView({ kind: 'folder', id: child.id })}
                  >
                    <FolderIcon size={14} />
                    <span>{child.name}</span>
                    <span className="side-count">{folderCount(child, false)}</span>
                  </button>
                  <button
                    type="button"
                    className="mini-action"
                    title="文件夹操作"
                    onClick={() => setMenuFor(menuFor === child.id ? null : child.id)}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                  {menuFor === child.id && (
                    <div className="folder-menu">
                      <button
                        type="button"
                        onClick={() => {
                          setMenuFor(null);
                          onRenameFolder(child);
                        }}
                      >
                        重命名
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => {
                          setMenuFor(null);
                          onDeleteFolder(child);
                        }}
                      >
                        删除
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          );
        })}
      </div>

      <div className="side-section">
        <div className="side-section-head">
          <span>标签</span>
        </div>
        {tags.length === 0 && <div className="side-empty">还没有标签</div>}
        {tags.slice(0, 12).map(({ tag, count }) => (
          <button
            type="button"
            key={tag}
            className={`tag-row${viewIs(view, 'tag', tag) ? ' active' : ''}`}
            onClick={() => onSelectView({ kind: 'tag', tag })}
          >
            <TagIcon size={13} />
            <span>#{tag}</span>
            <span className="side-count">{count}</span>
          </button>
        ))}
      </div>

      <div className="side-section">
        <div className="side-section-head">
          <span>文集</span>
          <button type="button" className="mini-action" title="新建文集" onClick={onNewCollection}>
            <Plus size={13} />
          </button>
        </div>
        {collections.length === 0 && <div className="side-empty">还没有文集</div>}
        {collections
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .map((collection) => (
            <button
              type="button"
              key={collection.id}
              className={`side-item collection${viewIs(view, 'collection', collection.id) ? ' active' : ''}`}
              onClick={() => onSelectView({ kind: 'collection', id: collection.id })}
            >
              <span className="side-item-icon">
                <BookOpen size={15} />
              </span>
              <span className="side-item-label">{collection.title}</span>
              <span className="side-count">{collectionCount(collection)}</span>
            </button>
          ))}
      </div>

      <div className="side-imports">
        <button type="button" className="side-import" onClick={onImportLegacy}>
          <Database size={13} />
          从旧应用导入
        </button>
        <button type="button" className="side-import" onClick={onImport}>
          <Upload size={13} />
          导入备份 JSON
        </button>
      </div>
      <div className="side-foot">
        <HardDrive size={12} />
        本地优先 · 自动保存
      </div>
    </aside>
  );
}
