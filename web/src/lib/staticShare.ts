import { API_ORIGIN } from './api';
import { db } from './db';
import { prepareReaderHtml } from './sanitize';
import { formatDate } from './time';
import type { Collection, Share, SharePayload } from '../types';

const GH_REPO = 'wanxian11/note';
const GH_BRANCH = 'main';
const TOKEN_KEY = 'sg.gh.token';
const LEGACY_TOKEN_KEY = 'nf.gh.token';
const BASE = import.meta.env.BASE_URL || '/';

export function getGhToken(): string {
  try {
    const current = localStorage.getItem(TOKEN_KEY);
    if (current) return current;
    const legacy = localStorage.getItem(LEGACY_TOKEN_KEY);
    if (legacy) {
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
    if (value.trim()) localStorage.setItem(TOKEN_KEY, value.trim());
    else localStorage.removeItem(TOKEN_KEY);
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

const READER_CSS = `
:root{color-scheme:light;--bg:#f1eee6;--paper:#fbf9f4;--paper-2:#f6f3ec;--ink:#211f1b;--ink-2:#3b3731;--muted:#6f685d;--faint:#716a5d;--line:#e6dfd2;--line-2:#d8cfbd;--accent:#b2573a;--accent-soft:#f4e3da;--sans:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei","Segoe UI",sans-serif;--serif:"Songti SC","Noto Serif CJK SC","Source Han Serif SC","SimSun",Georgia,serif;--mono:"SFMono-Regular",ui-monospace,Menlo,Consolas,monospace}
[data-theme=dark]{color-scheme:dark;--bg:#141311;--paper:#1c1a17;--paper-2:#171512;--ink:#ece6da;--ink-2:#d8d0c2;--muted:#b0a696;--faint:#8f8779;--line:#2e2a24;--line-2:#3a352d;--accent:#d98a6c;--accent-soft:#33231d}
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;background:var(--bg);color:var(--ink);font-family:var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--accent)}
.reader-top{position:sticky;top:0;z-index:10;display:flex;align-items:center;justify-content:space-between;gap:12px;padding:14px max(18px,calc((100vw - 1080px)/2));background:color-mix(in srgb,var(--bg) 86%,transparent);backdrop-filter:blur(12px);border-bottom:1px solid var(--line)}
.reader-brand{font-family:var(--serif);font-size:14px;letter-spacing:.16em;color:var(--muted);text-decoration:none}
.reader-actions{display:flex;align-items:center;gap:6px}
.icon-btn{display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;border:1px solid transparent;border-radius:9px;background:transparent;color:var(--muted);cursor:pointer}
.icon-btn:hover{border-color:var(--line);color:var(--ink)}
.btn{display:inline-flex;align-items:center;gap:6px;border:1px solid var(--line);background:var(--paper);color:var(--ink-2);border-radius:9px;padding:7px 12px;font-size:12.5px;cursor:pointer;text-decoration:none}
.btn:hover{border-color:var(--line-2)}
.reader-main{max-width:1120px;margin:0 auto;padding:40px 24px 80px}
.reader-layout{display:grid;grid-template-columns:minmax(0,760px) 220px;gap:56px;justify-content:center;align-items:start}
.reader-article{min-width:0}
.reader-collection{display:inline-block;font-size:11.5px;color:var(--accent);text-decoration:none;letter-spacing:.08em;margin-bottom:14px}
.reader-title{font-family:var(--serif);font-size:clamp(28px,4.2vw,44px);line-height:1.28;margin:0 0 14px;letter-spacing:.01em}
.reader-meta{color:var(--faint);font-size:11.5px;letter-spacing:.04em}
.reader-summary{font-family:var(--serif);color:var(--muted);font-size:16px;line-height:1.8;margin:22px 0 0;padding-left:14px;border-left:2px solid var(--line-2)}
.reader-content{font-family:var(--serif);font-size:18px;line-height:1.95;margin-top:36px}
.reader-content p{margin:0 0 1.05em}
.reader-content h1,.reader-content h2,.reader-content h3{font-family:var(--serif);line-height:1.35;margin:1.5em 0 .6em;letter-spacing:.01em}
.reader-content h1{font-size:1.6em}
.reader-content h2{font-size:1.35em}
.reader-content h3{font-size:1.15em}
.reader-content ul,.reader-content ol{padding-left:1.4em;margin:0 0 1em}
.reader-content li{margin:.3em 0}
.reader-content blockquote{margin:1.1em 0;padding:.2em 0 .2em 1em;border-left:3px solid var(--accent);color:var(--muted)}
.reader-content pre{background:#2b2823;color:#f4efe4;border-radius:10px;padding:16px 18px;overflow-x:auto;font-family:var(--mono);font-size:12.5px;line-height:1.7;margin:1.1em 0}
.reader-content code{font-family:var(--mono);font-size:.86em;background:rgba(33,31,27,.06);padding:.15em .35em;border-radius:4px}
.reader-content pre code{background:transparent;padding:0;font-size:inherit}
.reader-content hr{border:0;border-top:1px solid var(--line);margin:2em 0}
.reader-content a{color:var(--accent);text-decoration:underline;text-underline-offset:3px}
.reader-content img,.reader-content video{max-width:100%;height:auto;border-radius:8px}
.reader-content video{display:block;max-height:70vh;width:auto;margin:1.2em auto;background:#000}
.reader-content ul[data-type=taskList]{list-style:none;padding-left:0}
.reader-content ul[data-type=taskList] li{display:flex;gap:8px;align-items:flex-start}
.reader-content ul[data-type=taskList] li>label{flex:0 0 auto;margin-top:.45em}
.reader-content input[type=checkbox]{accent-color:var(--accent);width:14px;height:14px;pointer-events:none}
.reader-content ul[data-type=taskList] li>div{flex:1;min-width:0}
.reader-content li[data-checked=true]>div{color:var(--muted);text-decoration:line-through}
.reader-content table{border-collapse:collapse;width:100%;margin:1.1em 0;font-size:.92em}
.reader-content th,.reader-content td{border:1px solid var(--line);padding:7px 10px;text-align:left;vertical-align:top}
.reader-content th{background:var(--paper-2);font-weight:600}
.reader-foot{margin-top:56px;padding-top:22px;border-top:1px solid var(--line);display:flex;flex-direction:column;gap:18px}
.reader-prev-next{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.reader-nav-link{display:flex;align-items:center;gap:8px;padding:12px;border:1px solid var(--line);border-radius:10px;text-decoration:none;color:var(--ink-2);font-size:12.5px;background:var(--paper);min-width:0}
.reader-nav-link.next{justify-content:flex-end;text-align:right}
.reader-nav-link small{display:block;color:var(--faint);font-size:10.5px;margin-bottom:2px}
.reader-nav-link span{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.reader-nav-link:hover{border-color:var(--line-2)}
.reader-toc{position:sticky;top:88px;border-left:1px solid var(--line);padding-left:18px;max-height:calc(100dvh - 120px);overflow-y:auto}
.reader-toc-title{font-size:10.5px;letter-spacing:.16em;color:var(--faint);margin-bottom:8px}
.reader-toc-item{display:block;width:100%;text-align:left;border:0;background:transparent;color:var(--muted);font-size:12px;line-height:1.5;padding:5px 0;text-decoration:none}
.reader-toc-item:hover{color:var(--ink)}
.reader-toc-item.level-3{padding-left:12px;font-size:11.5px}
.reader-lock,.reader-message{max-width:460px;margin:80px auto;text-align:center;color:var(--muted)}
.reader-lock h1,.reader-message h1{font-family:var(--serif);color:var(--ink);font-size:24px;margin:16px 0 8px}
.reader-lock form{display:flex;gap:8px;margin-top:18px}
.reader-lock input{flex:1;min-width:0;border:1px solid var(--line);background:var(--paper);color:var(--ink);border-radius:9px;padding:9px 12px;font-size:14px}
.reader-lock .btn{background:var(--accent);border-color:var(--accent);color:#fff8f3}
.form-error{color:#a5483d;font-size:12px;margin-top:10px}
.collection-list{list-style:none;margin:28px 0 0;padding:0;display:flex;flex-direction:column;gap:14px}
.collection-item{display:block;padding:18px 20px;border:1px solid var(--line);border-radius:12px;background:var(--paper);text-decoration:none;color:inherit}
.collection-item:hover{border-color:var(--line-2)}
.collection-item h2{font-family:var(--serif);font-size:19px;margin:0 0 6px}
.collection-item p{margin:0;color:var(--muted);font-size:13px;line-height:1.7}
.collection-item time{display:block;color:var(--faint);font-size:11px;margin-top:8px;letter-spacing:.04em}
@media (max-width:1080px){.reader-layout{grid-template-columns:minmax(0,760px)}.reader-toc{display:none}}
@media (max-width:640px){.reader-main{padding:24px 18px 64px}.reader-content{font-size:17px;line-height:1.9}.reader-prev-next{grid-template-columns:1fr}}
`;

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
