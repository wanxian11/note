import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Check, Copy, Share2 } from 'lucide-react';
import { copyText, shareOrCopy } from '../lib/clipboard';
import { useToast } from './Toast';

interface SharePanelProps {
  url: string;
  title: string;
}

export function SharePanel({ url, title }: SharePanelProps) {
  const [qr, setQr] = useState('');
  const [copied, setCopied] = useState(false);
  const toast = useToast();

  useEffect(() => {
    let cancelled = false;
    if (!url) {
      setQr('');
      return;
    }
    QRCode.toDataURL(url, {
      margin: 1,
      width: 280,
      errorCorrectionLevel: 'M',
      color: { dark: '#211F1B', light: '#FFFFFF' },
    })
      .then((data) => {
        if (!cancelled) setQr(data);
      })
      .catch(() => {
        if (!cancelled) setQr('');
      });
    return () => {
      cancelled = true;
    };
  }, [url]);

  const handleCopy = async () => {
    const ok = await copyText(url);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
      toast('链接已复制');
    } else {
      toast('复制失败，请长按上面的链接手动复制');
    }
  };

  const handleShare = async () => {
    const result = await shareOrCopy(url, title);
    if (result === 'copied') toast('链接已复制');
    if (result === 'failed') toast('分享失败，请手动复制链接');
  };

  return (
    <div className="share-panel">
      <div className="qr-wrap">
        {qr ? <img className="qr-img" src={qr} alt="文章二维码，长按可识别" /> : <div className="qr-placeholder" />}
        <p className="qr-hint">微信里长按二维码识别，或复制链接</p>
      </div>
      <div className="share-link-row">
        <code className="share-link">{url}</code>
        <button type="button" className="btn ghost small" onClick={handleCopy}>
          {copied ? <Check size={14} /> : <Copy size={14} />}
          {copied ? '已复制' : '复制'}
        </button>
      </div>
      <button type="button" className="btn soft wide" onClick={handleShare}>
        <Share2 size={15} /> 系统分享
      </button>
    </div>
  );
}
