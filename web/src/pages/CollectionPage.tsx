import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Moon, Sun } from 'lucide-react';
import { db } from '../lib/db';
import { api } from '../lib/api';
import { sharesInCollection } from '../lib/share';
import { formatDate } from '../lib/time';
import type { Collection, Share } from '../types';

export function CollectionPage() {
  const { collectionId } = useParams<{ collectionId: string }>();
  const [collection, setCollection] = useState<Collection | undefined>(undefined);
  const [shares, setShares] = useState<Share[]>([]);
  const [dark, setDark] = useState(() => localStorage.getItem('reader.dark') === '1');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    if (!collectionId) {
      setCollection(undefined);
      setShares([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    void (async () => {
      if (api.remote) {
        try {
          const data = await api.getPublicCollection(collectionId);
          if (!cancelled) {
            setCollection(data.collection);
            setShares(data.shares);
            setLoading(false);
          }
          return;
        } catch {
          // fall through to the local copy
        }
      }
      const found = await db.collections.get(collectionId);
      const rows = await sharesInCollection(collectionId);
      if (!cancelled) {
        setCollection(found);
        setShares(rows);
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [collectionId]);

  useEffect(() => {
    localStorage.setItem('reader.dark', dark ? '1' : '0');
  }, [dark]);

  useEffect(() => {
    if (collection) document.title = `${collection.title} · 拾光笔记`;
  }, [collection]);

  return (
    <div className="reader-shell" data-theme={dark ? 'dark' : 'light'}>
      <header className="reader-top">
        <Link className="reader-brand link" to="/">
          拾光笔记
        </Link>
        <div className="reader-actions">
          <button type="button" className="icon-btn" onClick={() => setDark(!dark)} aria-label={dark ? '切换浅色' : '切换深色'}>
            {dark ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      <main className="reader-main">
        {!collection && !loading ? (
          <div className="reader-message">
            <h1>文集不存在</h1>
            <p>这条文集链接可能已经失效。</p>
            <Link className="btn soft" to="/">
              <ArrowLeft size={15} /> 返回首页
            </Link>
          </div>
        ) : (
          <div className="collection-page">
            <div className="collection-head">
              <div className="collection-kicker">文集</div>
              <h1>{collection?.title || '加载中…'}</h1>
              {collection?.description && <p>{collection.description}</p>}
              <div className="collection-count">{shares.length} 篇文章</div>
            </div>

            <div className="collection-list">
              {shares.map((share, index) => (
                <Link className="collection-item" key={share.id} to={`/p/${share.id}`}>
                  <span className="collection-index">{String(index + 1).padStart(2, '0')}</span>
                  <span className="collection-item-main">
                    <strong>{share.title || '无标题'}</strong>
                    {share.summary && <span className="collection-summary">{share.summary}</span>}
                    <span className="collection-meta">{formatDate(share.updatedAt)}</span>
                  </span>
                </Link>
              ))}
              {!loading && shares.length === 0 && (
                <div className="collection-empty">这个文集还没有已发布的文章。</div>
              )}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
