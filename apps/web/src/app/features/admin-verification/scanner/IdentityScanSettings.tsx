import { useState } from 'react';
import { Eye, ScanLine, ShieldCheck } from 'lucide-react';
import type { IdentityScanSettings as ScanSettings } from '@homeservicemarketplace/contracts';
import { extractAuthError } from '../../../../lib/auth-errors';
import { useIdentityScanSettings } from './useIdentityScanSettings';
import { scanCopy } from './identity-scan-copy';
import './identity-scan.css';

type Mode = ScanSettings['mode'];

function ScannerControls({ t }: { t: typeof scanCopy.en }) {
  const { settings, action } = useIdentityScanSettings();
  const [draft, setDraft] = useState<Mode>();
  const { status } = extractAuthError(settings.error ?? action.error);
  if (status === 401 || status === 403) {
    return (
      <p className="ar-muted" role="status">
        {status === 401 ? t.expired : t.forbidden}
      </p>
    );
  }
  if (settings.isPending) {
    return <p role="status">{t.loading}</p>;
  }
  if (settings.isError) {
    return (
      <div className="ar-actions">
        <p role="status">{t.unavailable}</p>
        <button
          type="button"
          className="ar-button"
          disabled={settings.isFetching}
          onClick={() => void settings.refetch()}
        >
          {t.retry}
        </button>
      </div>
    );
  }

  const { configured, mode, ready } = settings.data;
  const selected = draft ?? mode;
  const busy = action.isPending || settings.isFetching;
  const testing = action.isPending && action.variables === 'TEST';
  const passed = configured && ready === true && !action.isError;
  const readiness = !configured
    ? t.setup
    : passed
      ? t.ready
      : ready === false
        ? t.failed
        : t.notTested;
  const needsTest = selected === 'CLAMAV' && !passed;

  return (
    <>
      <fieldset disabled={busy}>
        <legend className="sr-only">{t.legend}</legend>
        <div className="identity-scan-options">
          {(['CLAMAV', 'MANUAL'] as const).map((value) => {
            const Icon = value === 'CLAMAV' ? ScanLine : Eye;
            return (
              <label className="identity-scan-option" key={value}>
                <input
                  type="radio"
                  name="identity-screening"
                  value={value}
                  checked={selected === value}
                  aria-label={t.titles[value]}
                  aria-describedby={
                    mode === value ? `mode-${value} screening-current` : `mode-${value}`
                  }
                  onChange={() => {
                    setDraft(value);
                    action.reset();
                  }}
                />
                <span className="ar-actions">
                  <strong className="identity-scan-label">
                    <Icon aria-hidden size={18} />
                    {t.titles[value]}
                  </strong>
                  {mode === value && (
                    <span id="screening-current" className="ar-badge ar-badge-info">
                      {t.current}
                    </span>
                  )}
                </span>
                <span className="ar-muted" id={`mode-${value}`}>
                  {t.hints[value]}
                </span>
              </label>
            );
          })}
        </div>
      </fieldset>
      <div className="ar-subheader identity-scan-status">
        <p role="status">{testing ? t.testing : readiness}</p>
        <button
          type="button"
          className="ar-button"
          disabled={busy}
          onClick={() => action.mutate('TEST')}
        >
          {t.test}
        </button>
      </div>
      {selected !== mode && (
        <p className="ar-banner ar-banner-warning" role="status">
          {selected === 'MANUAL' ? t.manual : needsTest ? t.testFirst : t.automatic}
        </p>
      )}
      <div className="ar-actions">
        <button
          type="button"
          className="ar-button ar-button-primary"
          disabled={busy || selected === mode || needsTest}
          onClick={() => action.mutate(selected, { onSuccess: () => setDraft(undefined) })}
        >
          {action.isPending && !testing ? t.saving : t.save}
        </button>
        {action.isSuccess && action.variables !== 'TEST' && (
          <p role="status" className="ar-badge ar-badge-success">
            {t.saved}
          </p>
        )}
        {action.isError && (
          <p role="alert" className="ar-banner ar-banner-danger">
            {status === 429 ? t.rateLimit : action.variables === 'TEST' ? t.testError : t.saveError}
          </p>
        )}
      </div>
    </>
  );
}

export function IdentityScanSettings({ lang }: { lang: string }) {
  const ar = lang === 'ar';
  const t = ar ? scanCopy.ar : scanCopy.en;
  return (
    <section
      className="ar-card ar-stack identity-scan"
      id="identity-scan"
      aria-labelledby="identity-scan-title"
      dir={ar ? 'rtl' : 'ltr'}
    >
      <h2 className="ar-heading identity-scan-label" id="identity-scan-title">
        <ShieldCheck aria-hidden size={22} />
        {t.title}
      </h2>
      <ScannerControls t={t} />
    </section>
  );
}
