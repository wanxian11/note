import { useEffect, useState } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import { db } from '../lib/db';
import { publishNote, shareUrl, unpublishNote } from '../lib/share';
import { getGhToken, looksLikeGhToken, setGhToken } from '../lib/staticShare';
import type { Collection, Note, Share } from '../types';
import { SharePanel } from './SharePanel';
import { useToast } from './Toast';

interface PublishSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  note: Note | null;
  collections: Collection[];
}

export function PublishSheet({ open, onOpenChange, note, collections }: PublishSheetProps) {
  const toast = useToast();
  const [password, setPassword] = useState('');
  const [collectionId, setCollectionId] = useState('');
  const [summary, setSummary] = useState('');
  const [share, setShare] = useState<Share | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [token, setToken] = useState(() => getGhToken());

  useEffect(() => {
    if (!open || !note) return;
    // 每次打开都从本机存储重新读一次：旧标签页里可能还攥着已经换掉的旧 token，
    // 若沿用旧 state，点「更新发布」时会把旧值写回 localStorage 覆盖新值
    setToken(getGhToken());
    setPassword(note.password || '');
    setCollectionId(note.collectionId || '');
    setSummary(note.summary || '');
    setError('');
    let cancelled = false;
    if (note.shareId) {
      void db.shares.get(note.shareId).then((row) => {
        if (!cancelled) setShare(row || null);
      });
    } else {
      setShare(null);
    }
    return () => {
      cancelled = true;
    };
  }, [open, note?.id]);

  const handlePublish = async () => {
    if (!note) return;
    setBusy(true);
    setError('');
    try {
      const typed = token.trim();
      if (typed && !looksLikeGhToken(typed)) {
        setError('GitHub Token 格式不对（应以 ghp_ 或 github_pat_ 开头）；上面那串如果是作者密码，请换成 GitHub 令牌');
        return;
      }
      // 输入框为空时用本机已存的令牌兜底（标签页可能是令牌写入之前打开的）
      const effective = typed || getGhToken();
      if (typed && typed !== getGhToken()) setGhToken(typed);
      if (!effective) {
        setError('未设置 GitHub Token：请在上面的输入框粘贴 GitHub 令牌（ghp_… 或 github_pat_… 开头）');
        return;
      }
      const latest = (await db.notes.get(note.id)) || note;
      const result = await publishNote(latest, {
        password,
        collectionId: collectionId || null,
        summary,
      });
      setShare(result);
      if (result.staticError) {
        toast('已保存到云端，但静态页没写成功');
      } else {
        toast(note.status === 'published' ? '已更新发布，静态页约 1 分钟生效' : '已发布，静态页约 1 分钟生效');
      }
    } catch (err) {
      setError((err as Error).message || '发布失败');
    } finally {
      setBusy(false);
    }
  };

  const handleUnpublish = async () => {
    if (!note) return;
    setBusy(true);
    setError('');
    try {
      await unpublishNote(note);
      if (share) setShare({ ...share, published: false });
      toast('已取消发布，链接会显示“已取消发布”');
    } catch (err) {
      setError((err as Error).message || '取消失败');
    } finally {
      setBusy(false);
    }
  };

  const url = share ? shareUrl(share.id) : '';

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="sheet-mask" />
        <Dialog.Content className="sheet publish-sheet" aria-describedby={undefined}>
          <div className="sheet-head">
            <Dialog.Title className="sheet-title">发布笔记</Dialog.Title>
            <Dialog.Close asChild>
              <button type="button" className="icon-btn" aria-label="关闭">
                <X size={18} />
              </button>
            </Dialog.Close>
          </div>

          {!note ? (
            <p className="sheet-empty">先选择一条笔记。</p>
          ) : (
            <>
              <div className="publish-note-name">{note.title || '无标题'}</div>

              <label className="field">
                <span>文集</span>
                <select value={collectionId} onChange={(event) => setCollectionId(event.target.value)}>
                  <option value="">不归入文集</option>
                  {collections.map((collection) => (
                    <option key={collection.id} value={collection.id}>
                      {collection.title}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>摘要</span>
                <textarea
                  value={summary}
                  rows={2}
                  placeholder="给读者看的一句话简介（可留空）"
                  onChange={(event) => setSummary(event.target.value)}
                />
              </label>

              <label className="field">
                <span>查看密码</span>
                <input
                  type="password"
                  value={password}
                  placeholder="留空 = 不加密"
                  autoComplete="new-password"
                  onChange={(event) => setPassword(event.target.value)}
                />
              </label>

              <label className="field">
                <span>GitHub Token（静态页通道）</span>
                <input
                  type="password"
                  value={token}
                  placeholder="ghp_…（只保存在本机）"
                  autoComplete="off"
                  onChange={(event) => setToken(event.target.value)}
                />
              </label>
              <p className="field-hint">
                发布时会把文章写成 GitHub Pages 上的静态页，读者不经过 Cloudflare，国内也能打开。Token 只存在这台设备的浏览器里，需要本仓库的 contents 写权限。
              </p>

              {error && <div className="form-error">{error}</div>}
              {share?.staticError && (
                <div className="form-error">
                  静态页提示：{share.staticError}。补好后点「更新发布」重试。
                </div>
              )}

              <div className="sheet-actions">
                <button type="button" className="btn primary" disabled={busy || !!note.deletedAt} onClick={handlePublish}>
                  {busy ? '处理中…' : note.status === 'published' ? '更新发布' : '发布'}
                </button>
                {note.status === 'published' && (
                  <button type="button" className="btn ghost" disabled={busy} onClick={handleUnpublish}>
                    取消发布
                  </button>
                )}
                <button type="button" className="btn ghost" onClick={() => onOpenChange(false)}>
                  关闭
                </button>
              </div>

              {share && (
                <div className="published-box">
                  <div className="published-head">
                    <span className={`status-dot ${share.published ? 'published' : 'draft'}`} />
                    {share.published ? '链接已生成，改完再点一次「更新发布」即可' : '当前链接已取消发布'}
                  </div>
                  {share.published && <SharePanel url={url} title={note.title || '拾光笔记'} />}
                </div>
              )}
            </>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
