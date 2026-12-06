import { Lock, LogIn } from 'lucide-react';
import { ProviderButton } from '../../provider-ui';
import { LIFECYCLE_COPY, type Lang } from '../copy/onboarding-hub-copy';
import { OnboardingAlert } from './OnboardingAlert';
import { OnboardingShell } from './OnboardingShell';

/** Static recovery content: no identity, draft, autosave, or protected query. */
export function OnboardingSessionExpiredScreen({
  lang,
  onClose,
  onSignIn,
}: {
  lang: Lang;
  onClose: () => void;
  onSignIn: () => void;
}) {
  const lifecycle = LIFECYCLE_COPY[lang];
  return (
    <OnboardingShell
      title={lifecycle.expiredTitle}
      progress={0}
      onClose={onClose}
      padded={false}
      footer={
        <ProviderButton
          tone="primary"
          shape="onboarding"
          size="block"
          onClick={onSignIn}
          data-testid="session-expired-sign-in"
        >
          {lifecycle.expiredCta}
        </ProviderButton>
      }
    >
      <div
        className="grid flex-1 text-center"
        style={{ alignContent: 'center', gap: 16, padding: '28px 20px 31px' }}
        data-testid="session-expired"
        role="status"
        aria-live="polite"
      >
        <span
          className="flex items-center justify-center bg-pv-accent-subtle text-pv-accent-hover"
          style={{ width: '72px', height: '72px', borderRadius: 24, margin: 'auto' }}
          aria-hidden="true"
        >
          <LogIn size={16} strokeWidth={1.8} />
        </span>
        <h2
          className="break-words text-pv-hero text-pv-text"
          style={{ fontWeight: 500, lineHeight: 1.4 }}
        >
          {lifecycle.expiredHeading}
        </h2>
        <p className="break-words text-pv-body text-pv-muted" style={{ lineHeight: 1.8 }}>
          {lifecycle.expiredLead}
        </p>
        <OnboardingAlert
          tone="danger"
          icon={Lock}
          title={lifecycle.expiredSafeTitle}
          body={lifecycle.expiredSafeBody}
          data-testid="session-expired-safe"
        />
      </div>
    </OnboardingShell>
  );
}
