import readerCss from '../styles/reader.css?raw';
import { API_ORIGIN } from './api';
import { db } from './db';
import { prepareReaderHtml } from './sanitize';
import { formatDate } from './time';
import type { Collection, Share, SharePayload } from '../types';

const GH_REPO = 'wanxian11/note';
const GH_BRANCH = 'main';
const TOKEN_KEY = 'sg.gh.token';
const LEGACY_TOKEN_KEY = 'nf.gh.token';
// 静态文件总是发到仓库的 Pages 子目录，作者也可能从 Worker 根路径发布。
const BASE = '/' + GH_REPO.split('/')[1] + '/';

/* GitHub 令牌的常见前缀：ghp_/gho_/ghu_/ghs_/ghr_（经典）或 github_pat_（fine-grained）。
   作者密码是不带前缀的 sg-…，以前被误贴进 Token 框后会把真令牌覆盖掉。 */
const GH_TOKEN_SHAPE = /^(?:gh[pousr]|github_pat)_[A-Za-z0-9_]+$/;
export function looksLikeGhToken(value: string): boolean {
  return GH_TOKEN_SHAPE.test(value.trim());
}

export function getGhToken(): string {
  try {
    const current = localStorage.getItem(TOKEN_KEY);
    if (current && looksLikeGhToken(current)) return current;
    const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacy && looksLikeGhToken(legacy)) {
      localStorage.setItem(TOKEN_KEY, legacy);
      return legacy;
    }
  } catch {
    // ignore storage failures
  }
  return '';
}

export function setGhToken(value: string): void {
  try {
    const trimmed = value.trim();
    // 只接受真实令牌；空值/误贴的作者密码一律不写、也不删——空输入可能是旧标签页的过期状态，
    // 删掉会把别处已经存好的有效令牌清空
    if (trimmed && looksLikeGhToken(trimmed)) localStorage.setItem(TOKEN_KEY, trimmed);
  } catch {
    // ignore storage failures
  }
}

function sitePath(...parts: string[]): string {
  return `${BASE}${parts.join('/')}`.replace(/\/{2,}/g, '/');
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char] || char);
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...Array.from(bytes.subarray(i, i + chunk)));
  }
  return btoa(bin);
}

function textToBase64(text: string): string {
  return bytesToBase64(new TextEncoder().encode(text));
}

async function ghFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = getGhToken();
  if (!token) throw new Error('未设置 GitHub Token');
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      accept: 'application/vnd.github+json',
      ...(init.body ? { 'content-type': 'application/json' } : {}),
    },
  });
}

async function readFile(path: string): Promise<{ sha: string } | null> {
  const res = await ghFetch(`/repos/${GH_REPO}/contents/${encodeURI(path)}?ref=${GH_BRANCH}`);
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`GitHub 读取失败（${res.status}）`);
  const json = (await res.json()) as { sha?: string };
  return json.sha ? { sha: json.sha } : null;
}

async function writeFile(path: string, text: string, message: string): Promise<void> {
  const content = textToBase64(text);
  let lastError = '';
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await readFile(path);
    const res = await ghFetch(`/repos/${GH_REPO}/contents/${encodeURI(path)}`, {
      method: 'PUT',
      body: JSON.stringify({
        message,
        content,
        branch: GH_BRANCH,
        ...(existing ? { sha: existing.sha } : {}),
      }),
    });
    if (res.ok) return;
    lastError = `GitHub 写入失败（${res.status}）${(await res.text()).slice(0, 120)}`;
    if (res.status !== 409) break;
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  throw new Error(lastError);
}

async function deleteFile(path: string, message: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await readFile(path);
    if (!existing) return;
    const res = await ghFetch(`/repos/${GH_REPO}/contents/${encodeURI(path)}`, {
      method: 'DELETE',
      body: JSON.stringify({ message, sha: existing.sha, branch: GH_BRANCH }),
    });
    if (res.ok || res.status === 404) return;
    if (res.status !== 409) throw new Error(`GitHub 删除失败（${res.status}）`);
    await new Promise((resolve) => setTimeout(resolve, 900));
  }
  throw new Error('GitHub 删除冲突，稍后重试');
}

const IMAGE_KEY = /\/images\/([A-Za-z0-9._-]+)$/;

async function ensureMedia(key: string, absUrl: string): Promise<void> {
  const path = `media/${key}`;
  const existing = await readFile(path);
  if (existing) return;
  const bust = `${absUrl}${absUrl.includes('?') ? '&' : '?'}v=${Date.now()}`;
  const res = await fetch(bust, { cache: 'no-store' });
  if (!res.ok) throw new Error(`图片下载失败（${res.status}）`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const put = await ghFetch(`/repos/${GH_REPO}/contents/${encodeURI(path)}`, {
    method: 'PUT',
    body: JSON.stringify({ message: `media: ${key}`, content: bytesToBase64(bytes), branch: GH_BRANCH }),
  });
  if (!put.ok) throw new Error(`图片提交失败（${put.status}）`);
}

export async function rewriteImagesForStatic(html: string): Promise<{ html: string; failed: number }> {
  if (typeof DOMParser === 'undefined' || !html) return { html, failed: 0 };
  const doc = new DOMParser().parseFromString(`<body>${html}</body>`, 'text/html');
  let changed = false;
  let failed = 0;
  for (const img of Array.from(doc.body.querySelectorAll('img, video'))) {
    const src = img.getAttribute('src') || '';
    const match = src.match(IMAGE_KEY);
    if (!match) continue;
    const abs = /^https?:/i.test(src) ? src : `${API_ORIGIN || location.origin}${src}`;
    try {
      await ensureMedia(match[1], abs);
      img.setAttribute('src', sitePath('media', match[1]));
      changed = true;
    } catch {
      failed += 1;
    }
  }
  return { html: changed ? doc.body.innerHTML : html, failed };
}

const READER_CSS = readerCss;

function themeScript(): string {
  return `(function(){try{var d=localStorage.getItem('reader.dark')==='1';if(d)document.documentElement.setAttribute('data-theme','dark')}catch(e){}})();`;
}

function chromeScript(): string {
  return `(function(){
  var btn=document.getElementById('theme-toggle');
  function current(){return document.documentElement.getAttribute('data-theme')==='dark'}
  if(btn){btn.addEventListener('click',function(){
    var next=!current();
    if(next)document.documentElement.setAttribute('data-theme','dark');else document.documentElement.removeAttribute('data-theme');
    try{localStorage.setItem('reader.dark',next?'1':'0')}catch(e){}
    btn.textContent=next?'☀':'☾';
    btn.setAttribute('aria-label',next?'切换浅色':'切换深色');
  });
  btn.textContent=current()?'☀':'☾';}
  var copy=document.getElementById('copy-link');
  if(copy){copy.addEventListener('click',function(){
    var url=location.href;
    var done=function(){copy.textContent='已复制';setTimeout(function(){copy.textContent='复制链接'},1600)};
    if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).then(done).catch(function(){window.prompt('复制链接',url)})}
    else{window.prompt('复制链接',url)}
  });}
})();`;
}

const LOCK_SCRIPT = `(function(){
  var form=document.getElementById('lock-form');
  if(!form)return;
  var enc=document.getElementById('share-enc').textContent.trim();
  function b64u(s){s=s.replace(/-/g,'+').replace(/_/g,'/');while(s.length%4)s+='=';var bin=atob(s);var out=new Uint8Array(bin.length);for(var i=0;i<bin.length;i++)out[i]=bin.charCodeAt(i);return out}
  async function unlock(pw){
    var all=b64u(enc.slice(2));
    var salt=all.subarray(0,16),iv=all.subarray(16,28),ct=all.subarray(28);
    var km=await crypto.subtle.importKey('raw',new TextEncoder().encode(pw),'PBKDF2',false,['deriveKey']);
    var key=await crypto.subtle.deriveKey({name:'PBKDF2',salt:salt,iterations:150000,hash:'SHA-256'},km,{name:'AES-GCM',length:256},false,['decrypt']);
    var plain;
    try{plain=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:iv},key,ct))}catch(e){throw new Error('密码错误')}
    if(plain.length&&plain[0]!==123&&typeof DecompressionStream!=='undefined'){
      var ds=new DecompressionStream('deflate-raw');
      var w=ds.writable.getWriter();w.write(plain);w.close();
      plain=new Uint8Array(await new Response(ds.readable).arrayBuffer());
    }
    return JSON.parse(new TextDecoder().decode(plain));
  }
  form.addEventListener('submit',async function(ev){
    ev.preventDefault();
    var err=document.getElementById('lock-error');
    var btn=form.querySelector('button');
    err.textContent='';btn.disabled=true;btn.textContent='验证中…';
    try{
      var payload=await unlock(form.querySelector('input').value);
      document.getElementById('lock').hidden=true;
      document.getElementById('article').hidden=false;
      document.getElementById('doc-title').textContent=payload.title||'无标题';
      document.getElementById('doc-meta').textContent=new Date(payload.ts||Date.now()).toLocaleDateString('zh-CN')+' · 拾光笔记';
      document.getElementById('doc-content').innerHTML=payload.html||'<p></p>';
      document.title=(payload.title||'无标题')+' · 拾光笔记';
    }catch(e){
      err.textContent=e&&e.message?e.message:'密码错误';
      btn.disabled=false;btn.textContent='查看';
    }
  });
})();`;

interface StaticShareOptions {
  share: Share;
  payload: SharePayload;
  password: string;
}

function shareLink(id: string): string {
  return `${location.origin}${sitePath('p', id, '')}`;
}

function prevNextHtml(
  prev: { id: string; title: string } | null,
  next: { id: string; title: string } | null,
): string {
  if (!prev && !next) return '';
  const prevHtml = prev
    ? `<a class="reader-nav-link" href="${sitePath('p', prev.id, '')}"><span><small>上一篇</small>${escapeHtml(prev.title)}</span></a>`
    : '<span></span>';
  const nextHtml = next
    ? `<a class="reader-nav-link next" href="${sitePath('p', next.id, '')}"><span><small>下一篇</small>${escapeHtml(next.title)}</span></a>`
    : '<span></span>';
  return `<div class="reader-prev-next">${prevHtml}${nextHtml}</div>`;
}

export async function publishStaticShare({ share, payload, password }: StaticShareOptions): Promise<void> {
  const collection = share.collectionId ? await db.collections.get(share.collectionId) : null;
  let prev: Share | null = null;
  let next: Share | null = null;
  if (share.collectionId) {
    const siblings = (await db.shares.where('collectionId').equals(share.collectionId).toArray())
      .filter((item) => item.published)
      .sort((a, b) => a.createdAt - b.createdAt);
    const index = siblings.findIndex((item) => item.id === share.id);
    if (index > 0) prev = siblings[index - 1];
    if (index >= 0 && index < siblings.length - 1) next = siblings[index + 1];
  }

  const encrypted = !!password;
  const title = encrypted ? '加密内容' : payload.title || '无标题';
  const summary = encrypted ? '' : share.summary;
  const collectionHtml = collection
    ? `<a class="reader-collection" href="${sitePath('c', collection.id, '')}">${escapeHtml(collection.title)}</a>`
    : '';
  let articleHtml = '';
  let tocHtml = '';
  if (!encrypted) {
    const prepared = prepareReaderHtml(payload.html || '');
    articleHtml = prepared.html;
    if (prepared.toc.length > 1) {
      tocHtml = `<aside class="reader-toc" aria-label="目录"><div class="reader-toc-title">目录</div>${prepared.toc
        .map(
          (item) =>
            `<a class="reader-toc-item level-${item.level}" href="#${escapeHtml(item.id)}">${escapeHtml(item.text)}</a>`,
        )
        .join('')}</aside>`;
    }
  }

  const body = encrypted
    ? `<main class="reader-main"><div class="reader-lock" id="lock">
        <h1>这篇内容需要密码</h1>
        <p>输入作者提供的查看密码。</p>
        <form id="lock-form"><input type="password" placeholder="查看密码" autocomplete="current-password" required><button class="btn" type="submit">查看</button></form>
        <div class="form-error" id="lock-error"></div>
      </div>
      <div id="article" hidden>
        <h1 class="reader-title" id="doc-title"></h1>
        <div class="reader-meta" id="doc-meta"></div>
        <div class="reader-content" id="doc-content"></div>
      </div>
      <script type="application/json" id="share-enc">${escapeHtml(share.encoded)}</script>
      <script>${LOCK_SCRIPT}</script>
    </main>`
    : `<main class="reader-main"><div class="reader-layout"><article class="reader-article">
        ${collectionHtml}
        <h1 class="reader-title">${escapeHtml(title)}</h1>
        <div class="reader-meta">${formatDate(payload.ts)} · 拾光笔记</div>
        ${summary ? `<p class="reader-summary">${escapeHtml(summary)}</p>` : ''}
        <div class="reader-content">${articleHtml}</div>
        <footer class="reader-foot">
          ${prevNextHtml(prev, next)}
        </footer>
      </article>${tocHtml}</div></main>`;

  const html = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F6F3EC">
<title>${escapeHtml(title)} · 拾光笔记</title>${summary ? `\n<meta name="description" content="${escapeHtml(summary)}">` : ''}
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="拾光笔记">${summary ? `\n<meta property="og:description" content="${escapeHtml(summary)}">` : ''}
<script>${themeScript()}</script>
<style>${READER_CSS}</style>
</head>
<body>
<header class="reader-top">
  <a class="reader-brand" href="${BASE}">拾光笔记</a>
  <div class="reader-actions">
    <button class="icon-btn" id="theme-toggle" type="button" aria-label="切换深色">☾</button>
    <button class="btn" id="copy-link" type="button">复制链接</button>
  </div>
</header>
${body}
<script>${chromeScript()}</script>
</body>
</html>`;

  await writeFile(`p/${share.id}/index.html`, html, `publish: ${title} (${share.id})`);
}

function renderRevokedPage(): string {
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F6F3EC">
<title>已取消发布 · 拾光笔记</title>
<script>${themeScript()}</script>
<style>${READER_CSS}</style>
</head>
<body>
<header class="reader-top"><a class="reader-brand" href="${BASE}">拾光笔记</a><div class="reader-actions"><button class="icon-btn" id="theme-toggle" type="button" aria-label="切换深色">☾</button></div></header>
<main class="reader-main"><div class="reader-message"><h1>这篇内容已取消发布</h1><p>作者暂时关闭了这条链接，请稍后再试。</p></div></main>
<script>${chromeScript()}</script>
</body>
</html>`;
}

export async function deleteStaticShare(id: string): Promise<void> {
  await writeFile(`p/${id}/index.html`, renderRevokedPage(), `unpublish: ${id}`);
}

export async function publishStaticCollection(collectionId: string | null | undefined): Promise<void> {
  if (!collectionId) return;
  const collection = await db.collections.get(collectionId);
  if (!collection) return;
  const shares = (await db.shares.where('collectionId').equals(collectionId).toArray())
    .filter((item) => item.published)
    .sort((a, b) => b.createdAt - a.createdAt);
  if (!shares.length) {
    await deleteFile(`c/${collectionId}/index.html`, `collection empty: ${collection.title}`);
    return;
  }
  const html = renderCollectionPage(collection, shares);
  await writeFile(`c/${collectionId}/index.html`, html, `collection: ${collection.title}`);
}

function renderCollectionPage(collection: Collection, shares: Share[]): string {
  const items = shares
    .map(
      (share) => `<li><a class="collection-item" href="${sitePath('p', share.id, '')}">
        <h2>${escapeHtml(share.title || '无标题')}</h2>
        ${share.summary ? `<p>${escapeHtml(share.summary)}</p>` : ''}
        <time>${formatDate(share.updatedAt)}</time>
      </a></li>`,
    )
    .join('');
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#F6F3EC">
<title>${escapeHtml(collection.title)} · 拾光笔记</title>
${collection.description ? `<meta name="description" content="${escapeHtml(collection.description)}">` : ''}
<script>${themeScript()}</script>
<style>${READER_CSS}</style>
</head>
<body>
<header class="reader-top"><a class="reader-brand" href="${BASE}">拾光笔记</a><div class="reader-actions"><button class="icon-btn" id="theme-toggle" type="button" aria-label="切换深色">☾</button></div></header>
<main class="reader-main"><div class="reader-layout"><article class="reader-article">
<h1 class="reader-title">${escapeHtml(collection.title)}</h1>
${collection.description ? `<p class="reader-summary">${escapeHtml(collection.description)}</p>` : ''}
<ul class="collection-list">${items}</ul>
</article></div></main>
<script>${chromeScript()}</script>
</body>
</html>`;
}
