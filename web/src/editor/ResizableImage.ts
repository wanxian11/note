import Image from '@tiptap/extension-image';
import { mergeAttributes } from '@tiptap/core';

export const ResizableImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => element.getAttribute('width') || element.style.width?.replace('px', '') || null,
        renderHTML: (attributes) => (attributes.width ? { width: attributes.width } : {}),
      },
      align: {
        default: 'center',
        parseHTML: (element) => element.getAttribute('data-align') || 'center',
        renderHTML: (attributes) => ({ 'data-align': attributes.align || 'center' }),
      },
    };
  },

  renderHTML({ HTMLAttributes }) {
    return ['img', mergeAttributes(HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, editor, getPos }) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'img-node';
      wrapper.dataset.align = node.attrs.align || 'center';
      wrapper.contentEditable = 'false';

      const img = document.createElement('img');
      img.src = node.attrs.src;
      img.alt = node.attrs.alt || '';
      if (node.attrs.width) img.style.width = `${node.attrs.width}px`;

      const handle = document.createElement('span');
      handle.className = 'img-resize';
      handle.title = '拖动调整宽度';

      wrapper.append(img, handle);

      const selectImage = () => {
        const pos = typeof getPos === 'function' ? getPos() : null;
        if (typeof pos === 'number') editor.commands.setNodeSelection(pos);
      };

      img.addEventListener('click', selectImage);

      handle.addEventListener('mousedown', (event) => {
        event.preventDefault();
        event.stopPropagation();
        selectImage();
        const startX = event.clientX;
        const startWidth = img.getBoundingClientRect().width;
        const maxWidth = wrapper.parentElement?.clientWidth || 760;
        const onMove = (moveEvent: MouseEvent) => {
          const width = Math.max(96, Math.min(startWidth + moveEvent.clientX - startX, maxWidth));
          img.style.width = `${width}px`;
        };
        const onUp = (upEvent: MouseEvent) => {
          document.removeEventListener('mousemove', onMove);
          document.removeEventListener('mouseup', onUp);
          const width = Math.max(96, Math.min(startWidth + upEvent.clientX - startX, maxWidth));
          const pos = typeof getPos === 'function' ? getPos() : null;
          if (typeof pos === 'number') {
            editor.commands.updateAttributes('image', { width: Math.round(width) });
          }
        };
        document.addEventListener('mousemove', onMove);
        document.addEventListener('mouseup', onUp);
      });

      return {
        dom: wrapper,
        update(updatedNode) {
          if (updatedNode.type.name !== 'image') return false;
          img.src = updatedNode.attrs.src;
          img.alt = updatedNode.attrs.alt || '';
          img.style.width = updatedNode.attrs.width ? `${updatedNode.attrs.width}px` : '';
          wrapper.dataset.align = updatedNode.attrs.align || 'center';
          return true;
        },
      };
    };
  },
});
