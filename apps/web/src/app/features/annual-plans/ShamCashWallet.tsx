import { useRef, useState, type ReactNode } from 'react';
import { Check, Copy, MessageCircle, QrCode } from 'lucide-react';
import { QRCodeCanvas } from 'qrcode.react';
import { useLang } from '../../i18n/LanguageContext';
import './shamcash-wallet.css';

export function ShamCashWallet({
  code,
  children,
  ready,
}: {
  code: string;
  children: ReactNode;
  ready: boolean;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const address = useRef<HTMLElement>(null);
  const [result, setResult] = useState<'copied' | 'manual' | null>(null);

  async function copy() {
    try {
      await navigator.clipboard.writeText(code);
      setResult('copied');
    } catch {
      // WebViews and insecure origins may not expose the Clipboard API.
      setResult('manual');
      if (address.current) window.getSelection()?.selectAllChildren?.(address.current);
    }
  }

  const CopyIcon = result === 'copied' ? Check : Copy;
  return (
    <div className="ap-wallet">
      <div className="ap-wallet-mark" aria-hidden="true">
        <svg viewBox="0 0 40 46" width="32" height="37">
          <path fill="#8191c6" d="M11 0 40 16v11l-10 6-10-6 10-6-19-11Z" />
          <path fill="#70c2ae" d="M29 46 0 30V19l10-6 10 6-10 6 19 11Z" />
        </svg>
      </div>
      {children}
      {!ready && <p role="status">{ar ? 'جارٍ التحقق من الرمز…' : 'Checking QR code…'}</p>}
      {ready && (
        <>
          <div className="ap-wallet-address">
            <span>{ar ? 'كود محفظة شام كاش' : 'ShamCash wallet code'}</span>
            <bdi dir="ltr" ref={address}>
              {code}
            </bdi>
          </div>
          <div className="ap-wallet-actions">
            <button type="button" className="ap-button" onClick={copy}>
              <CopyIcon size={18} aria-hidden />
              {ar ? 'نسخ الكود' : 'Copy code'}
            </button>
            <a
              className="ap-button"
              href={`https://wa.me/?text=${encodeURIComponent(code)}`}
              target="_blank"
              rel="noopener noreferrer"
              referrerPolicy="no-referrer"
              aria-label={ar ? 'مشاركة الكود عبر واتساب' : 'Share code via WhatsApp'}
            >
              <MessageCircle size={18} aria-hidden />
              {ar ? 'واتساب' : 'WhatsApp'}
            </a>
          </div>
          <p role="status" className="ap-wallet-feedback">
            {result === 'copied' && (ar ? 'تم نسخ الكود' : 'Code copied')}
            {result === 'manual' &&
              (ar
                ? 'تعذّر النسخ التلقائي. حدّد الكود أعلاه واختر «نسخ».'
                : 'Select the code above and choose Copy to copy it manually.')}
          </p>
        </>
      )}
    </div>
  );
}

export function WalletQrGenerator({
  code,
  onCreate,
}: {
  code: string;
  onCreate: (uri: string) => void;
}) {
  const { lang } = useLang();
  const ar = lang === 'ar';
  const canvas = useRef<HTMLCanvasElement>(null);
  const [failed, setFailed] = useState(false);

  function generate() {
    try {
      const uri = canvas.current?.toDataURL('image/png');
      if (uri?.startsWith('data:image/png;base64,') && uri.length <= 65000) {
        onCreate(uri);
        return;
      }
    } catch {
      // Keep the draft unpublished when canvas export is unavailable.
    }
    setFailed(true);
  }

  return (
    <>
      <QRCodeCanvas
        ref={canvas}
        hidden
        value={code}
        size={264}
        marginSize={4}
        level="L"
        fgColor="#374971"
      />
      <button type="button" className="ap-button" onClick={generate}>
        <QrCode size={18} aria-hidden />
        {ar ? 'إنشاء الرمز من كود المحفظة' : 'Generate QR from wallet code'}
      </button>
      {failed && (
        <p role="alert" className="ap-notice ap-bad">
          {ar ? 'تعذّر إنشاء الرمز في هذا المتصفح.' : 'Unable to generate a QR in this browser.'}
        </p>
      )}
    </>
  );
}
