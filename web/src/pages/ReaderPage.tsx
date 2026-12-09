import { lazy, Suspense, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import * as Dialog from '@radix-ui/react-dialog';
import { ChevronLeft, ChevronRight, Lock, Moon, Share2, Sun, X } from 'lucide-react';
import { db } from '../lib/db';
import { copyText } from '../lib/clipboard';
import { decodeEncrypted } from '../lib/codec';
import { prepareReaderHtml, type TocItem } from '../lib/sanitize';
import { decodeHash, getShare, shareUrl, sharesInCollection, unlockShare } from '../lib/share';
import { formatDate } from '../lib/time';
import type { Collection, Share, SharePayload } from '../types';

const SharePanel = lazy(() => import('../components/SharePanel').then((module) => ({ default: module.SharePanel })));

interface ReaderPageProps {
  shareId?: string;
  legacyHash?: string;
}

export function ReaderPage({ shareId, legacyHash }: ReaderPageProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [share, setShare] = useState<Share | null>(null);
  const [payload, setPayload] = useState<SharePayload | null>(null);
  const [buffer, setBuffer] = useState<Uint8Array | null>(null);
  const [needsPassword, setNeedsPassword] = useState(false);
  const [password, setPassword] = useState('');
  const [passwordError, setPasswordError] = useState('');
  const [unlocking, setUnlocking] = useState(false);
  const [collection, setCollection] = useState<Collection | null>(null);
  const [siblings, setSiblings] = useState<Share[]>([]);
  const [dark, setDark] = useState(() => localStorage.getItem('reader.dark') === '1');
  const [shareOpen, setShareOpen] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;

    async function openShare(id: string) {
      const row = await getShare(id);
      if (cancelled) return;
      if (!row) {
        setError('链接不存在或已失效');
        return;
      }
      setShare(row);
      if (!row.published) return;
      if (row.encrypted) {
        setNeedsPassword(true);
        return;
      }
      setPayload({ v: 1, title: row.title, html: row.html, ts: row.updatedAt });
      if (row.collectionId) {
        const found = await db.collections.get(row.collectionId);
        if (!cancelled) setCollection(found || null);
        const list = await sharesInCollection(row.collectionId);
        if (!cancelled) setSiblings(list);
      }
    }

    async function load() {
      setLoading(true);
      setError('');
      setShare(null);
      setPayload(null);
      setBuffer(null);
      setNeedsPassword(false);
      setPassword('');
      setPasswordError('');
      setCollection(null);
      setSiblings([]);
      try {
        if (legacyHash) {
          if (legacyHash.replace(/^#/, '') === 'aidoge-tutorial') {
            setError('这条旧教程链接已迁移，请向作者获取新的分享链接。');
            return;
          }
          const result = await decodeHash(legacyHash);
          if (cancelled) return;
          if (result.kind === 'share') {
            await openShare(result.id);
          } else if (result.kind === 'payload') {
            setPayload(result.payload);
          } else if (result.kind === 'encrypted') {
            setBuffer(result.buffer);
            setNeedsPassword(true);
          } else {
            setError('这条链接格式不正确');
          }
        } else if (shareId) {
          await openShare(shareId);
        } else {
          setError('链接不完整');
        }
      } catch (err) {
        if (!cancelled) setError((err as Error).message || '打开失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [shareId, legacyHash]);

  useEffect(() => {
    localStorage.setItem('reader.dark', dark ? '1' : '0');
  }, [dark]);

  useEffect(() => {
    if (!payload) return;
    document.title = `${payload.title || '无标题'} · 拾光笔记`;
  }, [payload]);

  const prepared = useMemo(() => {
    if (!payload) return { html: '', toc: [] as TocItem[] };
    return prepareReaderHtml(payload.html);
  }, [payload]);

  useEffect(() => {
    const root = contentRef.current;
    if (!root) return;
    root.querySelectorAll('pre').forEach((pre) => {
      if (pre.querySelector('.code-copy')) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'code-copy';
      button.textContent = '复制';
      button.addEventListener('click', async () => {
        const code = pre.querySelector('code')?.textContent || pre.textContent || '';
        const ok = await copyText(code);
        button.textContent = ok ? '已复制' : '复制失败';
        window.setTimeout(() => {
          button.textContent = '复制';
        }, 1500);
      });
      pre.appendChild(button);
    });
  }, [prepared.html]);

  const handleUnlock = async (event: FormEvent) => {
    event.preventDefault();
    if (!password.trim()) return;
    setUnlocking(true);
    setPasswordError('');
    try {
      let result: SharePayload;
      if (buffer) {
        result = await decodeEncrypted(buffer, password);
      } else if (share) {
        result = await unlockShare(share, password);
      } else {
        throw new Error('链接不完整');
      }
      setPayload(result);
      setNeedsPassword(false);
      setPassword('');
      if (share) {
        setShare({ ...share, title: result.title, html: result.html });
        if (share.collectionId) {
          const found = await db.collections.get(share.collectionId);
          setCollection(found || null);
          setSiblings(await sharesInCollection(share.collectionId));
        }
      }
    } catch (err) {
      setPasswordError((err as Error).message || '密码错误');
    } finally {
      setUnlocking(false);
    }
  };

  const title = payload?.title || share?.title || '拾光笔记';
  const ts = payload?.ts || share?.updatedAt || Date.now();
  const pageUrl = share ? shareUrl(share.id) : typeof location !== 'undefined' ? location.href : '';
  const currentIndex = share ? siblings.findIndex((item) => item.id === share.id) : -1;
  const prev = currentIndex > 0 ? siblings[currentIndex - 1] : null;
  const next = currentIndex >= 0 && currentIndex < siblings.length - 1 ? siblings[currentIndex + 1] : null;

  const shareDialog = (
    <Dialog.Root open={shareOpen} onOpenChange={setShareOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="sheet-mask" />
        <Dialog.Content className="sheet share-sheet" aria-describedby={undefined}>
          <div className="sheet-head">
            <Dialog.Title className="sheet-title">分享这篇文章</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="icon-btn" aria-label="关闭">
                <X size={18} />
              </button>
            </Dialog.Close>
          </div>
          <Suspense fallback={<div className="qr-placeholder" />}>
            <SharePanel url={pageUrl} title={title} />
          </Suspense>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );

  return (
    <div className="reader-shell" data-theme={dark ? 'dark' : 'light'}>
      <header className="reader-top">
        <span className="reader-brand">拾光笔记</span>
        <div className="reader-actions">
          <button type="button" className="icon-btn" onClick={() => setDark(!dark)} aria-label={dark ? '切换浅色' : '切换深色'}>
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
          <button type="button" className="btn ghost small" onClick={() => setShareOpen(true)}>
            <Share2 size={15} /> 分享
          </button>
        </div>
      </header>

      {loading ? (
        <main className="reader-main">
          <div className="reader-skeleton">
            <div className="sk-line sk-title" />
            <div className="sk-line" />
            <div className="sk-line" />
            <div className="sk-line short" />
          </div>
        </main>
      ) : error ? (
        <main className="reader-main">
          <div className="reader-message">
            <h1>打不开这条链接</h1>
            <p>{error}</p>
            <button type="button" className="btn soft" onClick={() => setShareOpen(true)}>
              分享当前页面
            </button>
          </div>
        </main>
      ) : share && !share.published ? (
        <main className="reader-main">
          <div className="reader-message">
            <h1>这篇内容已取消发布</h1>
            <p>作者暂时关闭了这条链接，请稍后再试。</p>
          </div>
        </main>
      ) : needsPassword ? (
        <main className="reader-main">
          <div className="reader-lock">
            <span className="lock-icon">
              <Lock size={22} />
            </span>
            <h1>这篇内容需要密码</h1>
            <p>输入作者提供的查看密码。</p>
            <form onSubmit={handleUnlock}>
              <input
                type="password"
                value={password}
                placeholder="查看密码"
                autoFocus
                autoComplete="current-password"
                onChange={(event) => setPassword(event.target.value)}
              />
              <button type="submit" className="btn primary" disabled={unlocking}>
                {unlocking ? '验证中…' : '查看'}
              </button>
            </form>
            {passwordError && <div className="form-error">{passwordError}</div>}
          </div>
        </main>
      ) : payload ? (
        <main className="reader-main">
          <div className="reader-layout">
            <article className="reader-article">
              {collection && (
                <Link className="reader-collection" to={`/c/${collection.id}`}>
                  {collection.title}
                </Link>
              )}
              <h1 className="reader-title">{title}</h1>
              <div className="reader-meta">{formatDate(ts)} · 拾光笔记</div>
              {share?.summary && <p className="reader-summary">{share.summary}</p>}
              <div className="reader-content" ref={contentRef} dangerouslySetInnerHTML={{ __html: prepared.html }} />
              <footer className="reader-foot">
                <div className="reader-prev-next">
                  {prev ? (
                    <Link className="reader-nav-link" to={`/p/${prev.id}`}>
                      <ChevronLeft size={16} />
                      <span>
                        <small>上一篇</small>
                        {prev.title}
                      </span>
                    </Link>
                  ) : (
                    <span />
                  )}
                  {next ? (
                    <Link className="reader-nav-link next" to={`/p/${next.id}`}>
                      <span>
                        <small>下一篇</small>
                        {next.title}
                      </span>
                      <ChevronRight size={16} />
                    </Link>
                  ) : (
                    <span />
                  )}
                </div>
                <button type="button" className="btn ghost small" onClick={() => setShareOpen(true)}>
                  <Share2 size={14} /> 分享这篇文章
                </button>
              </footer>
            </article>

            {prepared.toc.length > 1 && (
              <aside className="reader-toc" aria-label="目录">
                <div className="reader-toc-title">目录</div>
                {prepared.toc.map((item) => (
                  <button
                    type="button"
                    key={item.id}
                    className={`reader-toc-item level-${item.level}`}
                    onClick={() => document.getElementById(item.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                  >
                    {item.text}
                  </button>
                ))}
              </aside>
            )}
          </div>
        </main>
      ) : (
        <main className="reader-main">
          <div className="reader-message">
            <h1>内容为空</h1>
            <p>作者还没有发布正文。</p>
          </div>
        </main>
      )}

      {shareDialog}
    </div>
  );
}
