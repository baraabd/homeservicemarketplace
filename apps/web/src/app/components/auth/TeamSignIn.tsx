import { AUTH_EXPERIENCES } from '../../../lib/auth-experience';
import { useAuth } from '../../../lib/auth-provider';
import { useLang } from '../../i18n/LanguageContext';
import { AuthConfigurationFeedback, AuthConnectionNotice } from './AuthChannelNotice';
import { AuthConfigurationGate } from './AuthConfigurationGate';
import { LoginScreen } from './AuthScreens';

/** Staff invitations bind a work email. Technical accounts may also have
 * a verified phone. Neither portal can override the platform policy. */
export function TeamSignIn({ portal }: { portal: 'staff' | 'technical' }) {
  const { login, verifyOtp, resendOtp } = useAuth();
  const { lang } = useLang();
  const staff = portal === 'staff';
  return (
    <AuthConfigurationGate initialChoice="email">
      {(channel, whatsappAvailable, configuration) => {
        if (configuration.status !== 'ready')
          return (
            <div className="p-4">
              <AuthConfigurationFeedback configuration={configuration} tone="admin" />
            </div>
          );
        if (staff && configuration.loginMode === 'whatsapp')
          return (
            <div className="p-5">
              <AuthConnectionNotice configuration={configuration} tone="admin" />
              <p
                role="status"
                className="rounded-2xl bg-amber-50 p-4 text-sm leading-6 text-amber-950"
              >
                {lang === 'ar'
                  ? 'دخول الموظفين غير متاح حاليًا. تتطلب دعوة العمل بريدًا إلكترونيًا، والمنصة تسمح بالدخول عبر واتساب فقط. تواصل مع مدير المنصة لتفعيل الدخول بالبريد.'
                  : 'Staff sign-in is unavailable. Invitations require a work email and the platform currently allows only WhatsApp. Ask your administrator to enable email sign-in.'}
              </p>
            </div>
          );
        return (
          <LoginScreen
            embedded
            technical={staff ? 'staff' : true}
            channel={staff ? 'email' : channel}
            configuration={
              staff ? { ...configuration, choice: 'email', choose: undefined } : configuration
            }
            whatsappAvailable={whatsappAvailable}
            experience={AUTH_EXPERIENCES.admin}
            onLogin={(identity, selected) =>
              login(selected === 'whatsapp' ? { phoneNumber: identity } : { email: identity })
            }
            onOtpVerify={verifyOtp}
            onOtpResend={resendOtp}
          />
        );
      }}
    </AuthConfigurationGate>
  );
}
