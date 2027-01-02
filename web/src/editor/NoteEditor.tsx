import { useCallback, useEffect, useRef, useState } from 'react';
import { EditorContent, useEditor, type Editor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableHeader from '@tiptap/extension-table-header';
import TableCell from '@tiptap/extension-table-cell';
import TaskList from '@tiptap/extension-task-list';
import TaskItem from '@tiptap/extension-task-item';
import Placeholder from '@tiptap/extension-placeholder';
import TextAlign from '@tiptap/extension-text-align';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { createLowlight } from 'lowlight';
import javascript from 'highlight.js/lib/languages/javascript';
import typescript from 'highlight.js/lib/languages/typescript';
import bash from 'highlight.js/lib/languages/bash';
import json from 'highlight.js/lib/languages/json';
import python from 'highlight.js/lib/languages/python';
import xml from 'highlight.js/lib/languages/xml';
import css from 'highlight.js/lib/languages/css';
import markdown from 'highlight.js/lib/languages/markdown';
import { ArrowLeft, RotateCcw, Send, Trash2, X } from 'lucide-react';
import type { Folder, Note } from '../types';
import { useToast } from '../components/Toast';
import { api, resolveAssetHtml } from '../lib/api';
import { compressImage, dataUrlToBlob } from '../lib/images';
import { NoteHeading } from './NoteHeading';
import { ResizableImage } from './ResizableImage';
import { VideoNode } from './VideoNode';
import { Toolbar } from './Toolbar';

const lowlight = createLowlight({ javascript, typescript, bash, json, python, xml, css, markdown });

const extensions = [
  StarterKit.configure({
    heading: false,
    codeBlock: false,
  }),
  NoteHeading.configure({ levels: [1, 2, 3] }),
  Underline,
  Link.configure({
    openOnClick: false,
    autolink: true,
    HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
  }),
  ResizableImage.configure({ inline: false, allowBase64: true }),
  VideoNode,
  Table.configure({ resizable: true }),
  TableRow,
  TableHeader,
  TableCell,
  TaskList,
  TaskItem.configure({ nested: true }),
  Placeholder.configure({ placeholder: '开始输入…' }),
  TextAlign.configure({ types: ['heading', 'paragraph'] }),
  CodeBlockLowlight.configure({ lowlight }),
];

interface NoteEditorProps {
  note: Note;
  folders: Folder[];
  showBack: boolean;
  onBack: () => void;
  onSave: (id: string, patch: Partial<Note>) => Promise<void>;
  onTrash: (id: string) => void;
  onRestore: (id: string) => void;
  onPurge: (id: string) => void;
  onPublish: () => void;
}

function TagInput({ tags, onChange }: { tags: string[]; onChange: (tags: string[]) => void }) {
  const [value, setValue] = useState('');

  const add = () => {
    const tag = value.trim().replace(/^#/, '');
    if (!tag) return;
    if (!tags.includes(tag)) onChange([...tags, tag]);
    setValue('');
  };

  return (
    <div className="tag-input">
      {tags.map((tag) => (
        <span className="tag-chip" key={tag}>
          #{tag}
          <button type="button" title="移除标签" onClick={() => onChange(tags.filter((t) => t !== tag))}>
            <X size={11} />
          </button>
        </span>
      ))}
      <input
        value={value}
        placeholder="加标签"
        aria-label="添加标签"
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ',') {
            event.preventDefault();
            add();
          }
        }}
        onBlur={add}
      />
    </div>
  );
}

export function NoteEditor({
  note,
  folders,
  showBack,
  onBack,
  onSave,
  onTrash,
  onRestore,
  onPurge,
  onPublish,
}: NoteEditorProps) {
  const toast = useToast();
  const [title, setTitle] = useState(note.title);
  const [charCount, setCharCount] = useState(note.text.length);
  const [pendingImages, setPendingImages] = useState(0);

  const noteIdRef = useRef(note.id);
  const titleRef = useRef(note.title);
  const saveRef = useRef(onSave);
  saveRef.current = onSave;
  const editorRef = useRef<Editor | null>(null);

  const pendingRef = useRef<{ id: string; title: string; html: string; text: string } | null>(null);
  const savingRef = useRef<Promise<boolean> | null>(null);
  const timerRef = useRef<number | null>(null);

  const flush = useCallback(() => {
    if (timerRef.current) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    // 发布和自动保存等待同一次写入。写入中又有编辑时，继续保存最新快照。
    if (savingRef.current) return savingRef.current;
    if (!pendingRef.current) return Promise.resolve(true);

    const save = async () => {
      while (pendingRef.current) {
        const pending = pendingRef.current;
        const { id, ...patch } = pending;
        await saveRef.current(id, patch);
        if (pendingRef.current === pending) pendingRef.current = null;
      }
      return true;
    };
    savingRef.current = save()
      .catch(() => {
        toast('笔记保存失败，请重试');
        return false;
      })
      .finally(() => { savingRef.current = null; });
    return savingRef.current;
  }, [toast]);

  const schedule = useCallback(
    (html: string, text: string, titleValue: string) => {
      pendingRef.current = { id: noteIdRef.current, title: titleValue, html, text };
      if (timerRef.current) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        void flush();
      }, 500);
    },
    [flush],
  );

  const insertImages = useCallback(async (files: File[]) => {
    const current = editorRef.current;
    if (!current || current.isDestroyed) return;
    setPendingImages((count) => count + files.length);
    try {
      for (const file of files) {
        const dataUrl = await compressImage(file);
        let src = dataUrl;
        if (api.remote) {
          try {
            const uploaded = await api.uploadImage(dataUrlToBlob(dataUrl), file.name);
            src = uploaded.url || dataUrl;
          } catch {
            // 上传失败时保留内嵌图片，随正文一起保存。
          }
        }
        if (current.isDestroyed) return;
        current.chain().focus().setImage({ src }).run();
      }
    } catch (error) {
      toast((error as Error).message || '图片插入失败');
    } finally {
      setPendingImages((count) => count - files.length);
    }
  }, [toast]);

  const editor = useEditor({
    extensions,
    content: '',
    editorProps: {
      attributes: {
        class: 'paper-content',
        spellcheck: 'false',
        role: 'textbox',
        'aria-multiline': 'true',
        'aria-label': '便签正文',
      },
      handlePaste: (_view, event) => {
        const files = Array.from(event.clipboardData?.files || []).filter((file) => file.type.startsWith('image/'));
        if (!files.length) return false;
        event.preventDefault();
        void insertImages(files);
        return true;
      },
    },
    onUpdate: ({ editor: current }) => {
      setCharCount(current.getText().length);
      schedule(current.getHTML(), current.getText(), titleRef.current);
    },
  });
  editorRef.current = editor;

  useEffect(() => {
    if (!editor) return;
    let cancelled = false;
    void flush().then(() => {
      if (cancelled) return;
      noteIdRef.current = note.id;
      titleRef.current = note.title;
      setTitle(note.title);
      setCharCount(note.text.length);
      editor.commands.setContent(resolveAssetHtml(note.html) || '<p></p>', false);
    });
    return () => {
      cancelled = true;
    };
  }, [editor, note.id, flush]);

  useEffect(() => {
    return () => {
      void flush();
    };
  }, [flush]);

  const handleTitle = (value: string) => {
    setTitle(value);
    titleRef.current = value;
    if (editor) schedule(editor.getHTML(), editor.getText(), value);
  };

  const handlePublish = async () => {
    if (await flush() && !editor?.isDestroyed) onPublish();
  };

  const handleTrash = async () => {
    if (await flush()) onTrash(note.id);
  };

  const folderOptions: { id: string; name: string; child: boolean }[] = [];
  folders
    .filter((folder) => !folder.parentId)
    .sort((a, b) => a.order - b.order)
    .forEach((root) => {
      folderOptions.push({ id: root.id, name: root.name, child: false });
      folders
        .filter((folder) => folder.parentId === root.id)
        .sort((a, b) => a.order - b.order)
        .forEach((child) => folderOptions.push({ id: child.id, name: child.name, child: true }));
    });

  return (
    <section className="editor-pane">
      <header className="editor-head">
        <div className="editor-head-left">
          {showBack && (
            <button type="button" className="icon-btn back-btn" onClick={onBack} title="返回列表" aria-label="返回列表">
              <ArrowLeft size={19} />
            </button>
          )}
          <span className={`status-dot ${note.deletedAt ? 'trash' : note.status}`} />
          <span className="editor-state">
            {note.deletedAt ? '回收站' : note.status === 'published' ? '已发布' : '草稿'}
          </span>
          <span className="dot-sep">·</span>
          <span className="editor-count">{charCount} 字</span>
        </div>
        <div className="editor-head-actions">
          {note.deletedAt ? (
            <>
              <button type="button" className="btn ghost" onClick={() => onRestore(note.id)}>
                <RotateCcw size={15} /> <span className="btn-label">恢复</span>
              </button>
              <button type="button" className="btn danger" onClick={() => onPurge(note.id)}>
                彻底删除
              </button>
            </>
          ) : (
            <>
              <button type="button" className="btn ghost" onClick={handleTrash} title="移入回收站">
                <Trash2 size={15} /> <span className="btn-label">移除</span>
              </button>
              <button type="button" className="btn primary" disabled={pendingImages > 0} onClick={handlePublish}>
                <Send size={15} />
                <span className="btn-label">{pendingImages > 0 ? '插图中…' : note.status === 'published' ? '更新发布' : '发布'}</span>
              </button>
            </>
          )}
        </div>
      </header>

      <Toolbar editor={editor} onInsertImages={insertImages} />

      <div className="editor-scroll">
        <div className="paper">
          <input
            className="paper-title"
            value={title}
            placeholder="标题"
            aria-label="便签标题"
            onChange={(event) => handleTitle(event.target.value)}
          />
          <div className="paper-meta">
            <select
              className="folder-select"
              value={note.folderId || ''}
              aria-label="选择文件夹"
              onChange={(event) => void onSave(note.id, { folderId: event.target.value || null })}
            >
              <option value="">未分类</option>
              {folderOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.child ? '　└ ' : ''}
                  {option.name}
                </option>
              ))}
            </select>
            <TagInput tags={note.tags} onChange={(tags) => void onSave(note.id, { tags })} />
          </div>
          <EditorContent editor={editor} />
          <div className="paper-bottom-space" />
        </div>
      </div>
    </section>
  );
}
