import DOMPurify from 'dompurify';
import { resolveAssetUrl } from './api';

let hooked = false;

function installHook() {
  if (hooked) return;
  hooked = true;
  DOMPurify.addHook('afterSanitizeAttributes', (node) => {
    if (node.tagName === 'A') {
      node.setAttribute('target', '_blank');
      node.setAttribute('rel', 'noopener noreferrer');
    }
    if (node.tagName === 'IMG') {
      node.setAttribute('loading', 'lazy');
    }
  });
}

export function sanitize(html: string): string {
  installHook();
  return DOMPurify.sanitize(html || '', {
    ADD_TAGS: ['input', 'label', 'figure', 'figcaption', 'video'],
    ADD_ATTR: [
      'data-type',
      'data-checked',
      'checked',
      'disabled',
      'type',
      'class',
      'style',
      'data-align',
      'width',
      'loading',
      'target',
      'rel',
      'controls',
      'playsinline',
      'preload',
      'poster',
      'src',
    ],
    ADD_DATA_URI_TAGS: ['img'],
    ALLOW_DATA_ATTR: true,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
  });
}

export interface TocItem {
  id: string;
  text: string;
  level: number;
}

export function prepareReaderHtml(html: string): { html: string; toc: TocItem[] } {
  const clean = sanitize(html);
  if (typeof DOMParser === 'undefined') return { html: clean, toc: [] };
  const doc = new DOMParser().parseFromString(`<body>${clean}</body>`, 'text/html');
  doc.body.querySelectorAll('img, video').forEach((img) => {
    const src = img.getAttribute('src');
    if (src) img.setAttribute('src', resolveAssetUrl(src));
  });
  const headings = Array.from(doc.body.querySelectorAll('h1,h2,h3')) as HTMLElement[];
  const toc: TocItem[] = [];
  headings.forEach((heading, index) => {
    const id = heading.id || `section-${index + 1}`;
    heading.id = id;
    const text = (heading.textContent || '').trim();
    if (text) toc.push({ id, text, level: Number(heading.tagName.slice(1)) });
  });
  return { html: doc.body.innerHTML, toc };
}
