import { ProviderAssistance } from '../features/tracking/ProviderAssistance';
import { useState } from 'react';
import { useNavigate } from 'react-router';

import { OnboardingShell } from '../features/provider-onboarding-v2/components/OnboardingShell';
import { REVIEW_FEEDBACK_COPY } from '../features/provider-onboarding-v2/copy/review-feedback-copy';
import { ProviderVerificationScreen } from '../features/provider-verification/components/ProviderVerificationScreen';
import { useLang } from '../i18n/LanguageContext';

/** Evidence belongs to applicants as well as active providers. Authorization
 * remains in the existing verification API and its server-owned actions.
 * Its own route module loads the evidence UI only when verification is opened. */
export function ProviderVerificationPage() {
  const { lang } = useLang();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <OnboardingShell
      title={REVIEW_FEEDBACK_COPY[lang].verificationTitle}
      closeBusy={busy}
      onClose={() => navigate('/provider/status')}
    >
      <ProviderAssistance stage="basics" number={1} authenticated />
      <ProviderVerificationScreen onBusyChange={setBusy} />
    </OnboardingShell>
  );
}
