import { FileText, Menu, Pin, Plus, Search, Trash2, X } from 'lucide-react';
import type { Note } from '../types';
import { formatRelative } from '../lib/time';

interface NoteListProps {
  notes: Note[];
  currentId: string | null;
  title: string;
  keyword: string;
  trash: boolean;
  onKeyword: (value: string) => void;
  onSelect: (id: string) => void;
  onNew: () => void;
  onOpenSidebar: () => void;
}

export function NoteList({
  notes,
  currentId,
  title,
  keyword,
  trash,
  onKeyword,
  onSelect,
  onNew,
  onOpenSidebar,
}: NoteListProps) {
  return (
    <section className="list-pane" aria-label="笔记列表">
      <header className="list-head">
        <div className="list-head-row">
          <button type="button" className="icon-btn mobile-only" onClick={onOpenSidebar} aria-label="打开侧栏">
            <Menu size={19} />
          </button>
          <div className="list-title">
            <h1>{title}</h1>
            <span className="list-count">{notes.length} 条</span>
          </div>
          <button type="button" className="icon-btn new-inline" onClick={onNew} title="新建笔记" aria-label="新建笔记">
            <Plus size={18} />
          </button>
        </div>
        <div className="search-box">
          <Search size={15} />
          <input
            value={keyword}
            placeholder="搜索标题、正文或标签"
            aria-label="搜索笔记"
            onChange={(event) => onKeyword(event.target.value)}
          />
          {keyword && (
            <button type="button" className="search-clear" onClick={() => onKeyword('')} aria-label="清空搜索">
              <X size={14} />
            </button>
          )}
        </div>
      </header>

      <div className="note-list">
        {notes.map((note) => (
          <button
            type="button"
            key={note.id}
            className={`note-card${currentId === note.id ? ' active' : ''}`}
            onClick={() => onSelect(note.id)}
          >
            <div className="note-card-top">
              <span className="note-card-title">{note.title.trim() || '无标题'}</span>
              {note.pinned ? <Pin size={13} className="pin-icon" /> : null}
            </div>
            <p className="note-snippet">{note.text.trim() || '空白笔记'}</p>
            <div className="note-card-meta">
              <span>{trash && note.deletedAt ? `删除于 ${formatRelative(note.deletedAt)}` : formatRelative(note.updatedAt)}</span>
              <span className="note-tags">
                {note.tags.slice(0, 2).map((tag) => (
                  <span className="mini-tag" key={tag}>
                    #{tag}
                  </span>
                ))}
                {note.tags.length > 2 && <span className="mini-tag">+{note.tags.length - 2}</span>}
              </span>
              {note.status === 'published' && !trash && <span className="published-mark">已发布</span>}
            </div>
          </button>
        ))}

        {notes.length === 0 && (
          <div className="list-empty">
            <span className="empty-icon">{trash ? <Trash2 size={22} /> : <FileText size={22} />}</span>
            <p>{trash ? '回收站是空的' : keyword ? '没有找到匹配的笔记' : '这里还没有笔记'}</p>
            {!trash && !keyword && (
              <button type="button" className="btn soft" onClick={onNew}>
                <Plus size={15} /> 新建第一条
              </button>
            )}
          </div>
        )}
      </div>

      {!trash && (
        <button type="button" className="fab mobile-only" onClick={onNew} aria-label="新建笔记">
          <Plus size={22} />
        </button>
      )}
    </section>
  );
}
