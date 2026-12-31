import { useState } from 'react';
import { Copy, MessageCircle, QrCode } from 'lucide-react';
import { QRCodeSVG } from 'qrcode.react';
import { ProviderButton } from '../provider-ui';
import { inviteUrl } from './programs';

export function ShareInvitation({ code, ar }: { code: string; ar: boolean }) {
  const [copied, setCopied] = useState<boolean>();
  const url = inviteUrl(code);
  const text =
    (ar ? 'انضم إلى بأمرك كمهني عبر دعوتي' : 'Join BAmrak as a professional with my invitation') +
    '\n' +
    url;
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  }
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <ProviderButton onClick={() => void copy()}>
          <Copy aria-hidden size={18} />
          {ar ? 'نسخ رابط الدعوة' : 'Copy invite link'}
        </ProviderButton>
        <a
          className="inline-flex min-h-11 items-center gap-2 rounded-xl border border-pv-border-strong bg-pv-surface px-4 font-bold text-pv-text focus-visible:outline-2 focus-visible:outline-pv-accent"
          href={'https://wa.me/?text=' + encodeURIComponent(text)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <MessageCircle aria-hidden size={17} />
          {ar ? 'مشاركة عبر واتساب' : 'Share on WhatsApp'}
        </a>
      </div>
      {copied === true && (
        <p role="status" className="text-pv-done">
          {ar ? 'نُسخ الرابط' : 'Link copied'}
        </p>
      )}
      {copied === false && (
        <label className="block">
          {ar ? 'انسخ الرابط يدويًا' : 'Copy the link manually'}
          <input
            dir="ltr"
            readOnly
            className="mt-1 min-h-11 w-full rounded-lg border border-pv-border-strong bg-pv-bg px-3 text-base"
            onFocus={(event) => event.target.select()}
            value={url}
          />
        </label>
      )}
      <details>
        <summary className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-lg text-pv-body font-semibold text-pv-accent focus-visible:outline-2 focus-visible:outline-pv-accent">
          <QrCode aria-hidden size={18} />
          {ar ? 'رمز الدعوة' : 'Invitation QR code'}{' '}
          <bdi dir="ltr" className="font-mono">
            {code}
          </bdi>
        </summary>
        <QRCodeSVG
          value={url}
          size={180}
          className="max-w-full rounded-xl"
          marginSize={4}
          title={ar ? 'امسح الرمز لفتح الدعوة' : 'Scan to open the invitation'}
        />
      </details>
    </div>
  );
}
