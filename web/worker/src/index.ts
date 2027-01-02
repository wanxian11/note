import { Hono } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';

type Bindings = {
  DB: D1Database;
  IMAGES: KVNamespace;
  ASSETS: Fetcher;
  AUTHOR_PASSWORD: string;
};

type Variables = { authorId: string };

const app = new Hono<{ Bindings: Bindings; Variables: Variables }>();
const COOKIE = 'sg_session';
const SESSION_DAYS = 30;

const ALLOWED_ORIGINS = new Set([
  'https://zhixings.net',
  'https://www.zhixings.net',
  'https://wanxian11.github.io',
  'http://127.0.0.1:4173',
  'http://127.0.0.1:5173',
]);

app.use('/api/*', async (c, next) => {
  const origin = c.req.header('origin') || '';
  if (ALLOWED_ORIGINS.has(origin)) c.header('Access-Control-Allow-Origin', origin);
  c.header('Vary', 'Origin');
  c.header('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  c.header('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  c.header('Access-Control-Max-Age', '86400');
  if (c.req.method === 'OPTIONS') return c.body(null, 204);
  await next();
});

function b64url(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return b64url(bytes);
}

function safeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.length !== right.length) return false;
  let diff = 0;
  for (let i = 0; i < left.length; i++) diff |= left[i] ^ right[i];
  return diff === 0;
}

function cookieOptions(c: { req: { url: string } }) {
  return {
    httpOnly: true,
    secure: new URL(c.req.url).protocol === 'https:',
    sameSite: 'Lax' as const,
    path: '/',
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  };
}

async function currentAuthor(c: { env: Bindings; req: { raw: Request } }): Promise<string | null> {
  const authorization = c.req.raw.headers.get('authorization') || '';
  let token = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() : '';
  if (!token) {
    const cookieHeader = c.req.raw.headers.get('cookie') || '';
    const match = cookieHeader.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
    if (match) token = decodeURIComponent(match[1]);
  }
  if (!token) return null;
  const tokenHash = await sha256Hex(token);
  const row = await c.env.DB.prepare('SELECT author_id, expires_at FROM sessions WHERE token_hash = ?')
    .bind(tokenHash)
    .first<{ author_id: string; expires_at: number }>();
  if (!row || row.expires_at < Date.now()) return null;
  return row.author_id;
}

const requireAuthor = async (c: any, next: () => Promise<void>) => {
  const author = await currentAuthor(c);
  if (!author) return c.json({ error: 'unauthorized' }, 401);
  c.set('authorId', author);
  await next();
};

function mapNote(row: any) {
  return {
    id: row.id,
    title: row.title || '',
    html: row.html || '',
    text: row.text || '',
    folderId: row.folder_id ?? null,
    tags: JSON.parse(row.tags || '[]'),
    status: row.status || 'draft',
    shareId: row.share_id ?? null,
    collectionId: row.collection_id ?? null,
    summary: row.summary || '',
    cover: row.cover || '',
    pinned: row.pinned ? 1 : 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    publishedAt: row.published_at ?? null,
    version: row.version || 1,
    deletedAt: row.deleted_at ?? null,
    password: null,
  };
}

function mapFolder(row: any) {
  return {
    id: row.id,
    name: row.name || '',
    parentId: row.parent_id ?? null,
    order: row.sort_order || 0,
    createdAt: row.created_at,
  };
}

function mapCollection(row: any) {
  return {
    id: row.id,
    title: row.title || '',
    description: row.description || '',
    cover: row.cover || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapShare(row: any) {
  return {
    id: row.id,
    noteId: row.note_id ?? null,
    title: row.title || '',
    html: row.html || '',
    encoded: row.encoded || '',
    encrypted: !!row.encrypted,
    collectionId: row.collection_id ?? null,
    summary: row.summary || '',
    cover: row.cover || '',
    published: !!row.published,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    version: row.version || 1,
    legacy: !!row.legacy,
  };
}

app.get('/api/health', (c) => c.json({ ok: true }));

app.post('/api/auth/login', async (c) => {
  const body = await c.req.json<{ password?: string }>().catch(() => ({ password: '' }));
  const password = String(body.password || '');
  if (!c.env.AUTHOR_PASSWORD) return c.json({ error: '服务端未设置 AUTHOR_PASSWORD' }, 500);
  if (!safeEqual(password, c.env.AUTHOR_PASSWORD)) return c.json({ error: '密码错误' }, 401);

  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const now = Date.now();
  const expiresAt = now + SESSION_DAYS * 24 * 60 * 60 * 1000;
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, author_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, 'author', now, expiresAt)
    .run();
  await c.env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now).run().catch(() => {});
  setCookie(c, COOKIE, token, cookieOptions(c));
  return c.json({ ok: true, token });
});

app.get('/api/auth/me', async (c) => {
  const author = await currentAuthor(c);
  if (!author) return c.json({ authenticated: false }, 401);
  return c.json({ authenticated: true });
});

app.post('/api/auth/logout', async (c) => {
  const authorization = c.req.header('authorization') || '';
  const bearer = authorization.toLowerCase().startsWith('bearer ') ? authorization.slice(7).trim() : '';
  const cookieToken = getCookie(c, COOKIE);
  for (const token of [bearer, cookieToken]) {
    if (!token) continue;
    const tokenHash = await sha256Hex(token);
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run().catch(() => {});
  }
  deleteCookie(c, COOKIE, { path: '/' });
  return c.json({ ok: true });
});

app.use('/api/sync', requireAuthor);
app.use('/api/shares', requireAuthor);
app.use('/api/shares/*', requireAuthor);
app.use('/api/images', requireAuthor);
app.use('/api/notes/*', requireAuthor);
app.use('/api/folders/*', requireAuthor);

app.get('/api/sync', async (c) => {
  const [notes, folders, collections, shares] = await Promise.all([
    c.env.DB.prepare('SELECT * FROM notes').all(),
    c.env.DB.prepare('SELECT * FROM folders').all(),
    c.env.DB.prepare('SELECT * FROM collections').all(),
    c.env.DB.prepare('SELECT * FROM shares').all(),
  ]);
  return c.json({
    notes: notes.results.map(mapNote),
    folders: folders.results.map(mapFolder),
    collections: collections.results.map(mapCollection),
    shares: shares.results.map(mapShare),
  });
});

app.post('/api/sync', async (c) => {
  const body = await c.req
    .json<{ notes?: any[]; folders?: any[]; collections?: any[]; shares?: any[] }>()
    .catch(() => ({} as any));
  const statements: D1PreparedStatement[] = [];

  (body.notes || []).slice(0, 1000).forEach((note: any) => {
    if (!note || !note.id) return;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO notes (id,title,html,text,folder_id,tags,status,share_id,collection_id,summary,cover,pinned,created_at,updated_at,published_at,version,deleted_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           title=excluded.title, html=excluded.html, text=excluded.text, folder_id=excluded.folder_id,
           tags=excluded.tags, status=excluded.status, share_id=excluded.share_id, collection_id=excluded.collection_id,
           summary=excluded.summary, cover=excluded.cover, pinned=excluded.pinned,
           updated_at=excluded.updated_at, published_at=excluded.published_at, version=excluded.version,
           deleted_at=excluded.deleted_at
         WHERE excluded.updated_at >= notes.updated_at`,
      ).bind(
        String(note.id),
        String(note.title || ''),
        String(note.html || ''),
        String(note.text || ''),
        note.folderId ?? null,
        JSON.stringify(Array.isArray(note.tags) ? note.tags : []),
        String(note.status || 'draft'),
        note.shareId ?? null,
        note.collectionId ?? null,
        String(note.summary || ''),
        String(note.cover || ''),
        note.pinned ? 1 : 0,
        Number(note.createdAt || Date.now()),
        Number(note.updatedAt || Date.now()),
        note.publishedAt ?? null,
        Number(note.version || 1),
        note.deletedAt ?? null,
      ),
    );
  });

  (body.folders || []).slice(0, 500).forEach((folder: any) => {
    if (!folder || !folder.id) return;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO folders (id,name,parent_id,sort_order,created_at) VALUES (?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET name=excluded.name, parent_id=excluded.parent_id, sort_order=excluded.sort_order`,
      ).bind(String(folder.id), String(folder.name || ''), folder.parentId ?? null, Number(folder.order || 0), Number(folder.createdAt || Date.now())),
    );
  });

  (body.collections || []).slice(0, 500).forEach((collection: any) => {
    if (!collection || !collection.id) return;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO collections (id,title,description,cover,created_at,updated_at) VALUES (?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET title=excluded.title, description=excluded.description, cover=excluded.cover, updated_at=excluded.updated_at`,
      ).bind(
        String(collection.id),
        String(collection.title || ''),
        String(collection.description || ''),
        String(collection.cover || ''),
        Number(collection.createdAt || Date.now()),
        Number(collection.updatedAt || Date.now()),
      ),
    );
  });

  (body.shares || []).slice(0, 1000).forEach((share: any) => {
    if (!share || !share.id) return;
    const encrypted = !!share.encrypted;
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO shares (id,note_id,title,html,encoded,encrypted,collection_id,summary,cover,published,created_at,updated_at,version,legacy)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET
           note_id=excluded.note_id, title=excluded.title, html=excluded.html, encoded=excluded.encoded,
           encrypted=excluded.encrypted, collection_id=excluded.collection_id, summary=excluded.summary,
           cover=excluded.cover, published=excluded.published, updated_at=excluded.updated_at,
           version=excluded.version, legacy=excluded.legacy
         WHERE excluded.updated_at >= shares.updated_at`,
      ).bind(
        String(share.id),
        share.noteId ?? null,
        String(share.title || ''),
        encrypted ? '' : String(share.html || ''),
        String(share.encoded || ''),
        encrypted ? 1 : 0,
        share.collectionId ?? null,
        encrypted ? '' : String(share.summary || ''),
        encrypted ? '' : String(share.cover || ''),
        share.published ? 1 : 0,
        Number(share.createdAt || Date.now()),
        Number(share.updatedAt || Date.now()),
        Number(share.version || 1),
        share.legacy ? 1 : 0,
      ),
    );
  });

  if (statements.length) await c.env.DB.batch(statements);
  return c.json({ ok: true, count: statements.length });
});

app.post('/api/shares', async (c) => {
  const body = await c.req.json<{ share?: any }>().catch(() => ({} as any));
  const share = body.share;
  if (!share || !share.id || !share.noteId) return c.json({ error: 'invalid share' }, 400);
  const encrypted = !!share.encrypted;
  const now = Date.now();
  await c.env.DB.prepare(
    `INSERT INTO shares (id,note_id,title,html,encoded,encrypted,collection_id,summary,cover,published,created_at,updated_at,version,legacy)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET
       note_id=excluded.note_id, title=excluded.title, html=excluded.html, encoded=excluded.encoded,
       encrypted=excluded.encrypted, collection_id=excluded.collection_id, summary=excluded.summary,
       cover=excluded.cover, published=excluded.published, updated_at=excluded.updated_at,
       version=excluded.version, legacy=excluded.legacy`,
  )
    .bind(
      String(share.id),
      String(share.noteId),
      String(share.title || ''),
      encrypted ? '' : String(share.html || ''),
      String(share.encoded || ''),
      encrypted ? 1 : 0,
      share.collectionId ?? null,
      encrypted ? '' : String(share.summary || ''),
      encrypted ? '' : String(share.cover || ''),
      share.published === false ? 0 : 1,
      Number(share.createdAt || now),
      Number(share.updatedAt || now),
      Number(share.version || 1),
      share.legacy ? 1 : 0,
    )
    .run();

  await c.env.DB.prepare(
    `UPDATE notes SET status='published', share_id=?, collection_id=?, summary=?, cover=?,
       published_at=COALESCE(published_at, ?), updated_at=? WHERE id=?`,
  )
    .bind(
      String(share.id),
      share.collectionId ?? null,
      encrypted ? '' : String(share.summary || ''),
      encrypted ? '' : String(share.cover || ''),
      now,
      now,
      String(share.noteId),
    )
    .run();

  return c.json({ ok: true });
});

app.post('/api/shares/:id/unpublish', async (c) => {
  const id = c.req.param('id');
  const now = Date.now();
  await c.env.DB.prepare('UPDATE shares SET published=0, updated_at=?, version=version+1 WHERE id=?').bind(now, id).run();
  await c.env.DB.prepare("UPDATE notes SET status='draft' WHERE share_id=?").bind(id).run();
  return c.json({ ok: true });
});

app.get('/api/public/shares/:id', async (c) => {
  const row = await c.env.DB.prepare('SELECT * FROM shares WHERE id = ?').bind(c.req.param('id')).first<any>();
  if (!row) return c.json({ error: 'not found' }, 404);
  if (!row.published) return c.json({ id: row.id, published: false });
  return c.json(mapShare(row));
});

app.get('/api/public/collections/:id', async (c) => {
  const id = c.req.param('id');
  const collection = await c.env.DB.prepare('SELECT * FROM collections WHERE id = ?').bind(id).first<any>();
  if (!collection) return c.json({ error: 'not found' }, 404);
  const shares = await c.env.DB.prepare('SELECT * FROM shares WHERE collection_id = ? AND published = 1 ORDER BY created_at ASC')
    .bind(id)
    .all();
  return c.json({ collection: mapCollection(collection), shares: shares.results.map(mapShare) });
});

// 浏览器压缩后仍可能带着原文件名，Pages 会按扩展名判断图片格式。
const imageExtensions: Record<string, string> = {
  'image/webp': 'webp',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/gif': 'gif',
};

app.post('/api/images', async (c) => {
  const form = await c.req.formData().catch(() => null);
  const file = form?.get('file');
  if (!(file instanceof File)) return c.json({ error: 'missing file' }, 400);
  const isImage = file.type.startsWith('image/');
  const isVideo = file.type.startsWith('video/');
  if (!isImage && !isVideo) return c.json({ error: 'not an image or video' }, 400);
  const limit = isVideo ? 24 * 1024 * 1024 : 8 * 1024 * 1024;
  if (file.size > limit) return c.json({ error: isVideo ? 'video too large' : 'image too large' }, 413);
  const originalExt = (file.name.split('.').pop() || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const ext = imageExtensions[file.type] || originalExt || 'bin';
  const key = `${crypto.randomUUID()}.${ext}`;
  await c.env.IMAGES.put(key, await file.arrayBuffer(), { metadata: { contentType: file.type } });
  return c.json({ url: `${new URL(c.req.url).origin}/images/${key}` });
});

app.delete('/api/notes/:id', async (c) => {
  await c.env.DB.prepare('DELETE FROM notes WHERE id = ?').bind(c.req.param('id')).run();
  return c.json({ ok: true });
});

app.delete('/api/folders/:id', async (c) => {
  const id = c.req.param('id');
  const children = await c.env.DB.prepare('SELECT id FROM folders WHERE parent_id = ?').bind(id).all();
  const ids = [id, ...children.results.map((row: any) => String(row.id))];
  for (const folderId of ids) {
    await c.env.DB.prepare('DELETE FROM folders WHERE id = ?').bind(folderId).run();
    await c.env.DB.prepare('UPDATE notes SET folder_id = NULL WHERE folder_id = ?').bind(folderId).run();
  }
  return c.json({ ok: true });
});

app.notFound((c) => c.json({ error: 'not found' }, 404));

async function serveImage(request: Request, env: Bindings, key: string): Promise<Response> {
  if (!key || key.includes('..')) return new Response('not found', { status: 404 });
  const result = await env.IMAGES.getWithMetadata(key, 'arrayBuffer');
  const value = result.value as ArrayBuffer | null;
  const metadata = result.metadata as { contentType?: string } | null;
  if (!value) return new Response('not found', { status: 404 });
  const headers = new Headers({
    'content-type': metadata?.contentType || 'application/octet-stream',
    'cache-control': 'public, max-age=31536000, immutable',
    'accept-ranges': 'bytes',
    Vary: 'Origin',
  });
  const origin = request.headers.get('origin') || '';
  if (ALLOWED_ORIGINS.has(origin)) headers.set('Access-Control-Allow-Origin', origin);

  const range = request.headers.get('range');
  const total = value.byteLength;
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
    if (match) {
      const start = match[1] ? Number(match[1]) : 0;
      const end = match[2] ? Math.min(Number(match[2]), total - 1) : total - 1;
      if (start <= end && start < total) {
        const chunk = value.slice(start, end + 1);
        headers.set('content-range', `bytes ${start}-${end}/${total}`);
        headers.set('content-length', String(chunk.byteLength));
        return new Response(chunk, { status: 206, headers });
      }
    }
  }
  return new Response(value, { headers });
}

export default {
  async fetch(request: Request, env: Bindings, ctx: ExecutionContext): Promise<Response> {
    const path = new URL(request.url).pathname;
    if (path.startsWith('/api/')) return app.fetch(request, env, ctx);
    // 旧分享和 Pages 静态页使用同一份媒体文件名，云端阅读时直接从 KV 读取。
    const media = path.match(/^\/(?:images|media|note\/media)\/(.*)$/);
    if (media) return serveImage(request, env, media[1]);
    return env.ASSETS.fetch(request);
  },
};
