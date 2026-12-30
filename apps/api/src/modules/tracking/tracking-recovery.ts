import type { RegistrationLead, TrackingSession } from '@homeservicemarketplace/database';
import type { AppConfigService } from '../../config/app-config.service';

export function webhookStatus(config: AppConfigService) {
  const signing = Boolean(config.get('TRACKING_WEBHOOK_SECRET'));
  return {
    mmpConfigured: Boolean(config.get('TRACKING_MMP_SECRET')),
    conversionConfigured: signing && Boolean(config.get('TRACKING_CONVERSION_URL')),
    recoveryConfigured:
      signing &&
      Boolean(config.get('TRACKING_RECOVERY_KEY')) &&
      Boolean(config.get('TRACKING_RECOVERY_URL')),
  };
}

type RecoveryLead = Pick<RegistrationLead, 'status' | 'recoveryConsent' | 'recoveryEnvelope'> & {
  session: Pick<TrackingSession, 'consentGranted' | 'recoveryConsent'>;
};

export function recoveryAllowed(lead: RecoveryLead, config: AppConfigService): boolean {
  return (
    webhookStatus(config).recoveryConfigured &&
    (lead.status === 'abandoned' || lead.status === 'needs_help') &&
    lead.recoveryConsent &&
    lead.session.recoveryConsent &&
    lead.session.consentGranted &&
    lead.recoveryEnvelope !== null
  );
}
