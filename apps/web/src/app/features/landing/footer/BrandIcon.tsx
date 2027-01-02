import { Globe } from 'lucide-react';

const marks: Record<string, React.ReactNode> = {
  Facebook: (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M14.4 22v-9h3.1l.5-3.6h-3.6V7.1c0-1 .4-1.8 1.9-1.8H18V2.1Q17 2 15.2 2c-3.2 0-5.3 1.9-5.3 5.4v2H7V13h2.9v9Z"
      />
    </>
  ),
  Instagram: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="5.1" strokeWidth="2.1" />
      <circle cx="12" cy="12" r="4.25" strokeWidth="2.1" />
      <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none" />
    </>
  ),
  TikTok: (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M14 2h3.15A5.2 5.2 0 0 0 22 7v3.6q-2.6.1-4.9-1.6v6.6A6.6 6.6 0 1 1 10 9v3.7a2.98 2.98 0 1 0 3.35 2.95V2Z"
      />
    </>
  ),
  Threads: (
    <>
      <path
        strokeWidth="2.1"
        d="M20.2 8.2C19.2 3.8 16.3 2 12 2 6.5 2 3.5 5.6 3.5 12s3.2 10 8.7 10c4.4 0 7.7-2.2 7.7-5.7 0-3.3-3.2-5.1-7-5.1-3.2 0-5.1 1.4-5.1 3.3 0 1.8 1.5 3 3.6 3 3.2 0 4.2-2.5 4.2-5.7 0-3.1-1.2-5.1-3.9-5.1-1.6 0-2.7.7-3.6 2"
      />
    </>
  ),
  android: (
    <>
      <g stroke="none">
        <path fill="#38b9f4" d="M3 2v20l10-10Z" />
        <path fill="#39d477" d="M3 2q.8-1 2-.3l12 6.9-4 4Z" />
        <path fill="#ff4f5c" d="M3 22q.8 1 2 .3l12-6.9-4-3.9Z" />
        <path fill="#ffcb40" d="m13 12 3.6-3.6 4 2.3q1.9 1.2 0 2.6l-4 2.3Z" />
      </g>
    </>
  ),
  ios: (
    <>
      <path
        fill="currentColor"
        stroke="none"
        d="M17 1a5.6 5.6 0 0 1-4.8 5c-.2-2.75 2.4-5 4.8-5ZM20.9 8.5c-1.4 1-2.6 2.2-2.6 4.2q.1 3 3.2 4.3c-.9 2.55-3 6-5.1 6-1.6 0-2.2-1-4.1-1s-2.8 1-4.1 1C5.7 23 2.3 17.3 2.3 12.8c0-4 2.9-6.7 6.1-6.7 1.55 0 2.95 1 4 1 1.3 0 2.55-1.1 4.2-1.1q2.85 0 4.3 2.5Z"
      />
    </>
  ),
  WhatsApp: (
    <>
      <path d="M3 21l1.4-5a9.25 9.25 0 1 1 3.5 3.6Z" />
      <path strokeWidth="2.6" d="M8 8q1 6 8 8M9 9l-1-2m7 8 2 1" />
    </>
  ),
};

export function BrandIcon({ name }: { name: string }) {
  const shape = marks[name];
  if (!shape) return <Globe aria-hidden size={20} />;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shape}
    </svg>
  );
}
