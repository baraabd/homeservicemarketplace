import { useState } from 'react';
import type { OtpChannel } from '../../../lib/auth-channel';
import type { SignupDetails } from '../../../lib/auth-api';
import { useQueryClient } from '@tanstack/react-query';
import type { MeResponse } from '@homeservicemarketplace/contracts';
import { ChevronLeft, ShieldCheck } from 'lucide-react';
import { useAuth } from '../../../lib/auth-provider';
import { AUTH_EXPERIENCES } from '../../../lib/auth-experience';
import { LoginScreen } from '../../components/auth/AuthScreens';
import { AuthConfigurationGate } from '../../components/auth/AuthConfigurationGate';
import { useLang } from '../../i18n/LanguageContext';
import { DeferredRequestStep } from '../../components/wizard/DeferredRequestStep';
import { requestStepLoader } from '../../components/wizard/requestStepLoader';
import type { GuestWizard } from './draft';

const loadSignUp = requestStepLoader(
  () => import('../../pages/SignUpFlow'),
  import.meta.glob<typeof import('../../pages/SignUpFlow')>('../../pages/SignUpFlow.tsx', {
    query: '?retry',
  }),
);
const experience = AUTH_EXPERIENCES.seeker;

export default function GuestCheckout({
  verification,
  saveForReload,
  back,
}: {
  verification: GuestWizard['verification'];
  saveForReload: GuestWizard['saveForReload'];
  back: () => void;
}) {
  const { login, verifyOtp, resendOtp } = useAuth();
  const client = useQueryClient();
  const ar = useLang().lang === 'ar';

  const [flow, setFlow] = useState<{
    form: 'login' | 'signup';
    choice?: OtpChannel;
    phone?: string;
  }>({ form: 'login' });
  const backToLogin = () => setFlow({ form: 'login', choice: flow.choice });
  const verify = async (challengeId: string, code: string, details?: SignupDetails) => {
    verification(true);
    let ownerId: string | undefined;
    try {
      await verifyOtp(challengeId, code, details);
      ownerId = client.getQueryData<MeResponse>(['auth', 'me'])?.id;
      if (!ownerId) throw new Error('Session missing');
    } finally {
      verification(false, ownerId);
    }
  };
  return (
    <AuthConfigurationGate key={flow.form} initialChoice={flow.choice}>
      {(channel, whatsappAvailable, configuration) =>
        flow.form === 'signup' ? (
          <DeferredRequestStep
            load={loadSignUp}
            surface={{ kind: 'signup', onBack: backToLogin, saveForReload }}
            stepProps={{
              configuration,
              experience,
              channel,
              whatsappAvailable,
              initialPhoneNumber: flow.phone,
              checkout: { onBack: backToLogin, onVerify: verify },
              returnTo: null,
            }}
          />
        ) : (
          <section
            className="mt-auto max-h-full overflow-y-auto overscroll-contain rounded-t-3xl bg-white pb-[env(safe-area-inset-bottom)] text-slate-950"
            data-testid="guest-checkout"
          >
            <div className="px-6 pt-2">
              <button
                type="button"
                className="flex min-h-11 items-center gap-1 text-sm font-bold text-slate-700"
                onClick={back}
              >
                <ChevronLeft className="rtl:rotate-180" size={18} />
                {ar ? 'العودة للطلب' : 'Back to request'}
              </button>
              <div className="mt-2 flex items-center gap-2">
                <ShieldCheck size={24} className="text-amber-700" />
                <h2 className="text-xl font-extrabold">
                  {ar ? 'تحقّق من حسابك' : 'Verify your account'}
                </h2>
              </div>
              <p className="mt-2 text-sm leading-6 text-slate-600">
                {ar
                  ? 'لتلقّي العروض ومتابعة طلبك. ستراجع التفاصيل قبل الإرسال.'
                  : 'Receive offers and track your request. You’ll review it before sending.'}
              </p>
              <button
                type="button"
                onClick={() => setFlow({ form: 'signup', choice: channel })}
                className="mt-3 min-h-11 w-full rounded-xl border border-amber-200 bg-amber-50 text-sm font-bold text-amber-950"
              >
                {ar ? 'أول مرة في بأمرك؟ أنشئ حسابًا' : 'New to BAmrak? Create an account'}
              </button>
            </div>
            <LoginScreen
              embedded
              experience={experience}
              configuration={configuration}
              channel={channel}
              whatsappAvailable={whatsappAvailable}
              onLogin={(identity, selected) =>
                login(selected === 'whatsapp' ? { phoneNumber: identity } : { email: identity })
              }
              onOtpVerify={verify}
              onOtpResend={resendOtp}
              onSignUp={(phone) => setFlow({ form: 'signup', choice: channel, phone })}
            />
          </section>
        )
      }
    </AuthConfigurationGate>
  );
}
