import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './styles/tokens.css';
import './styles/app.css';
import './styles/clear.css';

// 表镜液态玻璃按钮的追光：把指针位置写进 --mx / --my
document.addEventListener(
  'pointermove',
  (event) => {
    const target = (event.target as HTMLElement | null)?.closest?.('.btn, .side-item, .note-card, .icon-btn');
    if (!target) return;
    const rect = target.getBoundingClientRect();
    (target as HTMLElement).style.setProperty('--mx', `${(event.clientX - rect.left).toFixed(1)}px`);
    (target as HTMLElement).style.setProperty('--my', `${(event.clientY - rect.top).toFixed(1)}px`);
  },
  { passive: true },
);

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
