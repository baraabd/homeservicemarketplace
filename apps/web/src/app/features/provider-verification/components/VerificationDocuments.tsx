import { FileUp } from 'lucide-react';
import type {
  ProviderVerificationDocument,
  ProviderVerificationRequirement,
} from '@homeservicemarketplace/contracts';

import { useLang } from '../../../i18n/LanguageContext';
import { Badge } from '../../../components/ui/badge';
import { ProviderButton } from '../../provider-ui/primitives';
import {
  DOCUMENT_KIND_LABELS,
  SCAN_STATE_LABELS,
  UI_COPY,
} from '../copy/provider-verification-copy';
import type { RenewalStep, VerificationView } from '../verification-view-state';

interface VerificationDocumentsProps {
  view: VerificationView;
  documents?: ProviderVerificationDocument[];
  renewalStep: RenewalStep | null;
  disabled: boolean;
  onChoose?: (target: ProviderVerificationRequirement) => void;
  showFileHint: boolean;
}

/** Never offer a second replacement action for the slot already targeted by
 * the main upload button. Other current slots remain independently editable. */
function canReplace(
  document: ProviderVerificationDocument,
  primary: ProviderVerificationRequirement | null,
) {
  return (
    !document.superseded &&
    document.scanState !== 'PENDING' &&
    document.scanState !== 'SCAN_FAILED' &&
    !(primary?.kind === document.kind && primary.serviceCategoryId === document.serviceCategoryId)
  );
}

export function VerificationDocuments({
  view,
  documents,
  renewalStep,
  disabled,
  onChoose,
  showFileHint,
}: VerificationDocumentsProps) {
  const { lang } = useLang();
  const t = UI_COPY[lang];

  // Even a clean scan on the expired case is not evidence for the new request.
  if (view.state === 'REVERIFICATION_REQUIRED') return null;
  const files = Array.isArray(documents) ? documents : [];
  const primary = renewalStep === 'upload' && onChoose ? view.uploadTarget : null;
  const showRequirements = renewalStep
    ? primary !== null && view.outstanding.length > 1
    : view.outstanding.length > 0;

  return (
    <>
      {showRequirements && (
        <section aria-label={t.requirementsHeading} className="space-y-1">
          <h3 className="text-sm font-semibold">{t.requirementsHeading}</h3>
          <ul className="space-y-1" data-testid="verification-requirements">
            {view.outstanding.map((r, i) => (
              <li key={`${r.kind}-${r.serviceCategoryId ?? 'none'}-${i}`} className="text-sm">
                {DOCUMENT_KIND_LABELS[lang][r.kind]}
              </li>
            ))}
          </ul>
        </section>
      )}

      {(!renewalStep || files.length > 0) && (
        <section aria-label={t.documentsHeading} className="space-y-1">
          <h3 className="text-sm font-semibold">{t.documentsHeading}</h3>
          {files.length === 0 ? (
            <p className="text-sm text-muted-foreground" data-testid="verification-no-documents">
              {t.noDocuments}
            </p>
          ) : (
            <ul className="space-y-2" data-testid="verification-documents">
              {files.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{DOCUMENT_KIND_LABELS[lang][d.kind]}</span>
                  <Badge
                    variant={
                      d.scanState === 'CLEAN'
                        ? 'default'
                        : d.scanState === 'PENDING' || d.scanState === 'SCAN_FAILED'
                          ? 'secondary'
                          : 'destructive'
                    }
                    data-testid={`document-${d.id}`}
                    data-scan={d.scanState}
                  >
                    {SCAN_STATE_LABELS[lang][d.scanState]}
                  </Badge>
                  {d.superseded && (
                    <span className="text-xs text-muted-foreground">{t.replaced}</span>
                  )}
                  {!d.superseded &&
                    d.scanState === 'SCAN_FAILED' &&
                    view.state !== 'SCAN_RETRY_PENDING' && (
                      <span className="basis-full text-xs text-muted-foreground">
                        {t.scanRetryNote}
                      </span>
                    )}
                  {onChoose && canReplace(d, primary) && (
                    <ProviderButton
                      shape="onboarding"
                      tone="secondary"
                      disabled={disabled}
                      onClick={() => onChoose(d)}
                    >
                      {t.replace}
                      <span className="sr-only"> {DOCUMENT_KIND_LABELS[lang][d.kind]}</span>
                    </ProviderButton>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {primary && (
        <div
          data-testid="verification-upload-target"
          className="flex items-start gap-3 rounded-2xl border border-pv-border bg-pv-surface p-4"
        >
          <FileUp size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-pv-accent" />
          <div className="space-y-1">
            <h3 className="text-sm font-bold text-pv-text">
              {DOCUMENT_KIND_LABELS[lang][primary.kind]}
            </h3>
            {showFileHint && <p className="text-sm leading-6 text-pv-muted">{t.fileTypes}</p>}
          </div>
        </div>
      )}
    </>
  );
}
