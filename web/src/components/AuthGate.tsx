import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { api, ApiError } from '../lib/api';
import { flushOutbox, syncAll } from '../lib/sync';
import { useToast } from './Toast';

export function AuthGate({ children }: { children: ReactNode }) {
  const toast = useToast();
  const [state, setState] = useState<'checking' | 'login' | 'syncing' | 'ready'>(
    api.remote ? 'checking' : 'ready',
  );
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!api.remote) return;
    let cancelled = false;
    void (async () => {
      try {
        await api.me();
        if (cancelled) return;
        setState('syncing');
        await syncAll();
        await flushOutbox();
        if (!cancelled) setState('ready');
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 401) {
          api.clearToken();
          setState('login');
        } else {
          setState('login');
          setError(`连接后端失败：${(err as Error).message}`);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault();
    if (!password.trim()) return;
    setBusy(true);
    setError('');
    try {
      await api.login(password);
      setState('syncing');
      await syncAll();
      await flushOutbox();
      setState('ready');
    } catch (err) {
      const message = (err as Error).message || '登录失败';
      setError(err instanceof ApiError && err.status === 0 ? `${message}。也可以先点「离线打开（不同步）」继续写。` : message);
      setState('login');
    } finally {
      setBusy(false);
    }
  };

  if (!api.remote || state === 'ready') return <>{children}</>;

  if (state === 'checking' || state === 'syncing') {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <div className="brand-mark">拾</div>
          <h1>拾光笔记</h1>
          <p>{state === 'checking' ? '正在连接云端…' : '正在同步笔记…'}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <form className="auth-card" onSubmit={handleLogin}>
        <div className="brand-mark">拾</div>
        <h1>拾光笔记</h1>
        <p>输入作者密码，登录你的云端写作台。</p>
        <input
          type="password"
          value={password}
          placeholder="作者密码"
          aria-label="作者密码"
          autoFocus
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
        />
        <button type="submit" className="btn primary wide" disabled={busy}>
          {busy ? '登录中…' : '登录'}
        </button>
        {error && <div className="form-error">{error}</div>}
        <button type="button" className="auth-offline" onClick={() => setState('ready')}>
          离线打开（不同步）
        </button>
        <p className="auth-hint">密码就是 Cloudflare 环境变量 `AUTHOR_PASSWORD` 的值。</p>
        <button
          type="button"
          className="auth-offline"
          onClick={() => {
            void syncAll().catch((err) => toast(`同步失败：${(err as Error).message}`));
          }}
        >
          重新同步
        </button>
      </form>
    </div>
  );
}
