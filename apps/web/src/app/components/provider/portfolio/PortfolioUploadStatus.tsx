import { Image as ImageIcon, LoaderCircle } from 'lucide-react';
import { PORTFOLIO_COPY, type Lang } from './portfolio-copy';
import type { PortfolioProgress } from './usePortfolioUpload';

interface Props {
  lang: Lang;
  file: File;
  progress: PortfolioProgress;
}

export function PortfolioUploadStatus({ lang, file, progress }: Props) {
  const t = PORTFOLIO_COPY[lang];
  const size = new Intl.NumberFormat(lang, {
    style: 'unit',
    unit: file.size >= 1_000_000 ? 'megabyte' : 'kilobyte',
    maximumFractionDigits: 1,
  }).format(file.size >= 1_000_000 ? file.size / 1_000_000 : Math.ceil(file.size / 1000));
  // Browser progress tracks bytes sent to our API. When the request body
  // has been sent we still need the storage response and the gallery record.
  const transferring = typeof progress === 'number' && progress < 100;
  const label = progress === 'preparing' ? t.preparing : transferring ? t.uploading : t.saving;
  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="min-w-0 space-y-2">
      <div className="flex items-center gap-2 text-pv-label text-pv-text">
        <ImageIcon size={18} className="shrink-0 text-pv-accent" aria-hidden="true" />
        <bdi dir="auto" className="truncate font-medium">
          {file.name}
        </bdi>
        <span className="ms-auto shrink-0 text-pv-help text-pv-muted">{size}</span>
      </div>
      {progress !== null && (
        <div data-testid="portfolio-progress" className="space-y-1.5">
          <div className="flex items-center gap-2 text-pv-help text-pv-text">
            <span role="status">{label}</span>
            {transferring ? (
              <bdi className="ms-auto tabular-nums" aria-hidden="true">
                {new Intl.NumberFormat(lang, { style: 'percent' }).format(progress / 100)}
              </bdi>
            ) : (
              <LoaderCircle
                className="ms-auto motion-safe:animate-spin"
                size={16}
                aria-hidden="true"
              />
            )}
          </div>
          {transferring && (
            <div
              role="progressbar"
              aria-label={label}
              aria-valuenow={progress}
              className="h-1.5 overflow-hidden rounded-full bg-pv-border"
            >
              <div
                className="h-full rounded-full bg-pv-accent motion-safe:transition-[width]"
                style={{ width: `${progress}%` }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
