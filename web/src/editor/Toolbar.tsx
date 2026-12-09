import type { ReactNode } from 'react';
import type { Editor } from '@tiptap/react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Code2,
  Heading2,
  Image as ImageIcon,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Redo2,
  Strikethrough,
  Table,
  Underline as UnderlineIcon,
  Undo2,
} from 'lucide-react';
import { api } from '../lib/api';
import { compressImage, dataUrlToBlob, pickImageFile } from '../lib/images';

interface ToolButtonProps {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}

function ToolButton({ label, active, disabled, onClick, children }: ToolButtonProps) {
  return (
    <button
      type="button"
      className={`tool-btn${active ? ' on' : ''}`}
      title={label}
      aria-label={label}
      aria-pressed={!!active}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Divider() {
  return <span className="tool-sep" aria-hidden="true" />;
}

export function Toolbar({ editor }: { editor: Editor | null }) {
  if (!editor) return null;

  const addImage = async () => {
    const file = await pickImageFile();
    if (!file) return;
    try {
      const dataUrl = await compressImage(file);
      let src = dataUrl;
      if (api.remote) {
        try {
          src = (await api.uploadImage(dataUrlToBlob(dataUrl), file.name)).url;
        } catch {
          // keep the local data URL when the upload fails
        }
      }
      editor.chain().focus().setImage({ src }).run();
    } catch (error) {
      window.alert((error as Error).message || '图片插入失败');
    }
  };

  const editLink = () => {
    const previous = (editor.getAttributes('link').href as string | undefined) || '';
    const url = window.prompt('链接地址', previous || 'https://');
    if (url === null) return;
    if (!url.trim()) {
      editor.chain().focus().extendMarkRange('link').unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange('link').setLink({ href: url.trim() }).run();
  };

  const imageSelected = editor.isActive('image');

  return (
    <div className="toolbar" role="toolbar" aria-label="格式工具">
      <ToolButton label="加粗" active={editor.isActive('bold')} onClick={() => editor.chain().focus().toggleBold().run()}>
        <Bold size={17} />
      </ToolButton>
      <ToolButton label="斜体" active={editor.isActive('italic')} onClick={() => editor.chain().focus().toggleItalic().run()}>
        <Italic size={17} />
      </ToolButton>
      <ToolButton
        label="下划线"
        active={editor.isActive('underline')}
        onClick={() => editor.chain().focus().toggleUnderline().run()}
      >
        <UnderlineIcon size={17} />
      </ToolButton>
      <ToolButton
        label="删除线"
        active={editor.isActive('strike')}
        onClick={() => editor.chain().focus().toggleStrike().run()}
      >
        <Strikethrough size={17} />
      </ToolButton>
      <Divider />
      <ToolButton
        label="二级标题"
        active={editor.isActive('heading', { level: 2 })}
        onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
      >
        <Heading2 size={17} />
      </ToolButton>
      <ToolButton
        label="引用"
        active={editor.isActive('blockquote')}
        onClick={() => editor.chain().focus().toggleBlockquote().run()}
      >
        <Quote size={17} />
      </ToolButton>
      <ToolButton
        label="无序列表"
        active={editor.isActive('bulletList')}
        onClick={() => editor.chain().focus().toggleBulletList().run()}
      >
        <List size={17} />
      </ToolButton>
      <ToolButton
        label="有序列表"
        active={editor.isActive('orderedList')}
        onClick={() => editor.chain().focus().toggleOrderedList().run()}
      >
        <ListOrdered size={17} />
      </ToolButton>
      <ToolButton
        label="待办列表"
        active={editor.isActive('taskList')}
        onClick={() => editor.chain().focus().toggleTaskList().run()}
      >
        <ListChecks size={17} />
      </ToolButton>
      <ToolButton label="分割线" onClick={() => editor.chain().focus().setHorizontalRule().run()}>
        <Minus size={17} />
      </ToolButton>
      <Divider />
      <ToolButton label="插入图片" onClick={addImage}>
        <ImageIcon size={17} />
      </ToolButton>
      <ToolButton
        label="图片左对齐"
        disabled={!imageSelected}
        active={imageSelected && editor.getAttributes('image').align === 'left'}
        onClick={() => editor.chain().focus().updateAttributes('image', { align: 'left' }).run()}
      >
        <AlignLeft size={17} />
      </ToolButton>
      <ToolButton
        label="图片居中"
        disabled={!imageSelected}
        active={imageSelected && (editor.getAttributes('image').align || 'center') === 'center'}
        onClick={() => editor.chain().focus().updateAttributes('image', { align: 'center' }).run()}
      >
        <AlignCenter size={17} />
      </ToolButton>
      <ToolButton
        label="图片右对齐"
        disabled={!imageSelected}
        active={imageSelected && editor.getAttributes('image').align === 'right'}
        onClick={() => editor.chain().focus().updateAttributes('image', { align: 'right' }).run()}
      >
        <AlignRight size={17} />
      </ToolButton>
      <Divider />
      <ToolButton
        label="插入表格"
        onClick={() => editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()}
      >
        <Table size={17} />
      </ToolButton>
      <ToolButton
        label="代码块"
        active={editor.isActive('codeBlock')}
        onClick={() => editor.chain().focus().toggleCodeBlock().run()}
      >
        <Code2 size={17} />
      </ToolButton>
      <ToolButton label="链接" active={editor.isActive('link')} onClick={editLink}>
        <Link2 size={17} />
      </ToolButton>
      <Divider />
      <ToolButton label="撤销" disabled={!editor.can().chain().focus().undo().run()} onClick={() => editor.chain().focus().undo().run()}>
        <Undo2 size={17} />
      </ToolButton>
      <ToolButton label="重做" disabled={!editor.can().chain().focus().redo().run()} onClick={() => editor.chain().focus().redo().run()}>
        <Redo2 size={17} />
      </ToolButton>
    </div>
  );
}
