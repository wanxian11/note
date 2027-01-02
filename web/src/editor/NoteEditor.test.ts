import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { TiptapEditorHTMLElement } from '@tiptap/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { NoteEditor } from './NoteEditor';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function openNote(html: string) {
  const onSave = vi.fn(async () => {});
  const onPublish = vi.fn();
  await act(async () => {
    root.render(createElement(NoteEditor, {
      note: {
        id: 'test', title: '笔记', html, text: '', folderId: null, tags: [], status: 'published',
        shareId: 'share', collectionId: null, summary: '', cover: '', pinned: 0, createdAt: 1,
        updatedAt: 1, publishedAt: 1, version: 1, deletedAt: null, password: null,
      },
      folders: [], showBack: false, onSave, onPublish,
      onBack: vi.fn(), onTrash: vi.fn(), onRestore: vi.fn(), onPurge: vi.fn(),
    }));
  });
  const body = container.querySelector<TiptapEditorHTMLElement>('.paper-content')!;
  const heading = container.querySelector<HTMLButtonElement>('[aria-label="二级标题"]')!;
  const publish = container.querySelector<HTMLButtonElement>('.editor-head .primary')!;
  return { body, editor: body.editor!, heading, publish, onSave, onPublish };
}

describe('二级标题', () => {
  it('只转换旧笔记中由连续换行隔开的最后一行，并可一次撤销、重做', async () => {
    const html = '<p><strong>正文</strong><br><br>收益说明</p><p>下文</p>';
    const { editor, heading } = await openNote(html);
    act(() => {
      editor.commands.setTextSelection({ from: 5, to: 9 });
      heading.click();
    });
    const result = '<p><strong>正文</strong><br></p><h2>收益说明</h2><p>下文</p>';
    expect(editor.getHTML()).toBe(result);
    act(() => { editor.commands.undo(); });
    expect(editor.getHTML()).toBe(html);
    act(() => { editor.commands.redo(); });
    expect(editor.getHTML()).toBe(result);
  });

  it('保留反向选区、行内标记和对齐，再点一次只取消这行的标题', async () => {
    const { editor, heading } = await openNote('<p style="text-align: center">上文<br><strong>收益</strong><em>说明</em><br>下文</p>');
    act(() => {
      editor.commands.setTextSelection({ from: 8, to: 4 });
      heading.click();
    });
    const { doc, selection } = editor.state;
    expect(doc.textBetween(selection.from, selection.to)).toBe('收益说明');
    expect(selection.anchor).toBeGreaterThan(selection.head);
    expect(editor.getHTML()).toBe(
      '<p style="text-align: center;">上文</p><h2 style="text-align: center;"><strong>收益</strong><em>说明</em></h2><p style="text-align: center;">下文</p>',
    );
    act(() => heading.click());
    expect(editor.getHTML()).toContain('<p style="text-align: center;"><strong>收益</strong><em>说明</em></p>');
  });

  it('光标在段内换行的第一行时只转换这一行', async () => {
    const { editor } = await openNote('<p>收益说明<br>正文</p>');
    act(() => {
      editor.commands.setTextSelection(3);
      editor.commands.toggleHeading({ level: 2 });
    });
    expect(editor.getHTML()).toBe('<h2>收益说明</h2><p>正文</p>');
    expect(editor.state.selection.from).toBe(3);
  });

  it('选区带上行末换行符时不影响下一行', async () => {
    const { editor, heading } = await openNote('<p>上文<br>收益说明<br>下文</p>');
    act(() => {
      editor.commands.setTextSelection({ from: 4, to: 9 });
      heading.click();
    });
    expect(editor.getHTML()).toBe('<p>上文</p><h2>收益说明</h2><p>下文</p>');
  });

  it('拖到相邻段落边界时只转换实际选中的段落', async () => {
    const { editor, heading } = await openNote('<p>上文</p><p>收益说明</p><p>下文</p>');
    act(() => {
      editor.commands.setTextSelection({ from: 11, to: 3 });
      heading.click();
    });
    expect(editor.getHTML()).toBe('<p>上文</p><h2>收益说明</h2><p>下文</p>');
    expect(editor.state.selection.anchor).toBeGreaterThan(editor.state.selection.head);
  });

  it('跨段选择时保留两端未选中的行', async () => {
    const { editor, heading } = await openNote('<p>第一<br>第二</p><p>第三<br>第四</p>');
    act(() => {
      editor.commands.setTextSelection({ from: 4, to: 10 });
      heading.click();
    });
    expect(editor.getHTML()).toBe('<p>第一</p><h2>第二</h2><h2>第三</h2><p>第四</p>');
  });
});

it('粘贴图片上传完成并保存后才能更新发布', async () => {
  const { body, publish, onSave, onPublish } = await openNote('<p>正文</p>');
  const file = new File(['<svg/>'], 'image.svg', { type: 'image/svg+xml' });
  const paste = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(paste, 'clipboardData', { value: { files: [file], getData: () => '' } });
  let finish!: (result: { url: string }) => void;
  const upload = new Promise<{ url: string }>((resolve) => { finish = resolve; });
  const previous = api.remote;
  api.remote = true;
  try {
    const send = vi.spyOn(api, 'uploadImage').mockReturnValue(upload);
    await act(async () => {
      body.dispatchEvent(paste);
      await vi.waitFor(() => expect(send).toHaveBeenCalled());
    });
    expect(publish.disabled).toBe(true);
    await act(async () => { finish({ url: '/images/new.svg' }); });
    expect(publish.disabled).toBe(false);
    await act(async () => publish.click());
    expect(onSave).toHaveBeenCalledWith('test', expect.objectContaining({ html: expect.stringContaining('/images/new.svg') }));
    expect(onPublish).toHaveBeenCalledOnce();
  } finally {
    api.remote = previous;
  }
});

it('自动保存已经开始时，更新发布仍等待本次写入完成', async () => {
  const { editor, publish, onSave, onPublish } = await openNote('<p>正文</p>');
  vi.useFakeTimers();
  let finish!: () => void;
  onSave.mockReturnValueOnce(new Promise<void>((resolve) => { finish = resolve; }));
  await act(async () => {
    editor.commands.setImage({ src: '/images/photo.webp' });
    await vi.advanceTimersByTimeAsync(500);
  });
  expect(onSave).toHaveBeenCalledOnce();
  await act(async () => publish.click());
  expect(onPublish).not.toHaveBeenCalled();
  await act(async () => finish());
  expect(onPublish).toHaveBeenCalledOnce();
});

it('写入失败时保留插图，重试成功后才进入发布面板', async () => {
  const { editor, publish, onSave, onPublish } = await openNote('<p>正文</p>');
  onSave.mockRejectedValueOnce(new Error('storage full'));
  act(() => { editor.commands.setImage({ src: '/images/photo.webp' }); });
  await act(async () => publish.click());
  expect(onPublish).not.toHaveBeenCalled();
  await act(async () => publish.click());
  expect(onSave).toHaveBeenCalledTimes(2);
  expect(onSave).toHaveBeenLastCalledWith('test', expect.objectContaining({ html: expect.stringContaining('/images/photo.webp') }));
  expect(onPublish).toHaveBeenCalledOnce();
});
