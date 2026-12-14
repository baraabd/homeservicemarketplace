import { lazy, Suspense } from 'react';
import { useNavigate } from 'react-router';
import { Clock, ShieldAlert, ShieldCheck, ShieldX } from 'lucide-react';
import type { ProviderProfileStatus } from '@homeservicemarketplace/contracts';
import { useLang } from '../../i18n/LanguageContext';
import { useAuth } from '../../../lib/auth-provider';
import { ProviderButton } from '../../features/provider-ui';

const ProviderRenewalNotice = lazy(() => import('./ProviderRenewalNotice'));

interface CopyBlock {
  title: string;
  body: string;
  ctaLabel: string;
  // Whether the primary CTA should be enabled. DRAFT lets the user
  // re-enter the upgrade flow (defensive — should be unreachable in
  // practice because /upgrade is idempotent and would already have
  // promoted them to PENDING_REVIEW). The other states are pure
  // information surfaces; the CTA goes to /select.
  primaryCta: 'select' | 'upgrade';
  Icon: typeof Clock;
  // Tailwind classes for the icon halo. We stay inside the Provider
  // palette except for SUSPENDED/REJECTED, which use red so the
  // operator-applied lock state reads as "blocked, not pending".
  haloBg: string;
  haloText: string;
}

function copyFor(status: ProviderProfileStatus, lang: 'en' | 'ar'): CopyBlock {
  const en = (s: { title: string; body: string; ctaLabel: string }) => s;
  const ar = (s: { title: string; body: string; ctaLabel: string }) => s;
  switch (status) {
    case 'DRAFT': {
      const t =
        lang === 'ar'
          ? ar({
              title: 'أكمل بياناتك',
              body: 'ملفك جاهز ولكن يحتاج لاستكمال بعض البيانات قبل أن يصل لمرحلة المراجعة.',
              ctaLabel: 'إكمال الملف',
            })
          : en({
              title: 'Finish your provider profile',
              body: 'Your provider profile is created but missing details. Complete onboarding to submit it for review.',
              ctaLabel: 'Continue onboarding',
            });
      return {
        ...t,
        primaryCta: 'upgrade',
        Icon: ShieldCheck,
        haloBg: 'bg-blue-100',
        haloText: 'text-blue-700',
      };
    }
    case 'PENDING_REVIEW': {
      const t =
        lang === 'ar'
          ? ar({
              title: 'قيد المراجعة',
              body: 'تم استلام طلبك ويُراجع من قبل فريقنا. سنخبرك بمجرد تفعيل حسابك.',
              ctaLabel: 'العودة إلى التطبيقات',
            })
          : en({
              title: 'Pending review',
              body: 'Your provider application has been received and is being reviewed. We will notify you once your account is activated.',
              ctaLabel: 'Back to apps',
            });
      return {
        ...t,
        primaryCta: 'select',
        Icon: Clock,
        haloBg: 'bg-amber-100',
        haloText: 'text-amber-700',
      };
    }
    case 'SUSPENDED': {
      const t =
        lang === 'ar'
          ? ar({
              title: 'الحساب موقوف',
              body: 'تم إيقاف حسابك مؤقتاً. تواصل مع الدعم لمعرفة التفاصيل.',
              ctaLabel: 'العودة إلى التطبيقات',
            })
          : en({
              title: 'Account suspended',
              body: 'Your provider account has been temporarily suspended. Contact support for details.',
              ctaLabel: 'Back to apps',
            });
      return {
        ...t,
        primaryCta: 'select',
        Icon: ShieldAlert,
        haloBg: 'bg-red-100',
        haloText: 'text-red-700',
      };
    }
    case 'REJECTED': {
      const t =
        lang === 'ar'
          ? ar({
              title: 'تم رفض الطلب',
              body: 'لم تتم الموافقة على طلب التسجيل كمزوّد خدمة. للاستفسار، تواصل مع الدعم.',
              ctaLabel: 'العودة إلى التطبيقات',
            })
          : en({
              title: 'Application not approved',
              body: 'Your provider application was not approved at this time. Please contact support for more information.',
              ctaLabel: 'Back to apps',
            });
      return {
        ...t,
        primaryCta: 'select',
        Icon: ShieldX,
        haloBg: 'bg-red-100',
        haloText: 'text-red-700',
      };
    }
    case 'ACTIVE':
    default: {
      // Should be unreachable — caller branches on status before
      // mounting this component. Defensive fallback so a future
      // status enum addition does not crash the render.
      const t =
        lang === 'ar'
          ? ar({
              title: 'الحساب نشط',
              body: 'يمكنك الآن استخدام التطبيق.',
              ctaLabel: 'فتح التطبيق',
            })
          : en({
              title: 'Account active',
              body: 'You can now use the Provider app.',
              ctaLabel: 'Open app',
            });
      return {
        ...t,
        primaryCta: 'select',
        Icon: ShieldCheck,
        haloBg: 'bg-green-100',
        haloText: 'text-green-700',
      };
    }
  }
}

export interface ProviderStatusStateProps {
  status: ProviderProfileStatus;
  // The Provider profile screen owns the upgrade mutation and its
  // pending state — when the caller's primary CTA is "upgrade", we
  // delegate to it via this prop. Optional because PENDING / SUSPENDED
  // / REJECTED do not invoke an upgrade.
  onContinueOnboarding?: () => void;
  /** Legacy ACTIVE is not itself a work-access decision. */
  workAccessDenied?: boolean;
  /** The latest server capability; status alone never authorizes verification. */
  canManageVerification?: boolean;
  /** A narrow renewal workflow may be available while work remains suspended. */
  renewal?: 'required' | 'pending';
}

export function ProviderStatusState({
  status,
  onContinueOnboarding,
  workAccessDenied = false,
  canManageVerification = false,
  renewal,
}: ProviderStatusStateProps) {
  const navigate = useNavigate();
  const { logout } = useAuth();
  const { lang, dir, darkMode } = useLang();
  const localized = lang === 'ar' ? 'ar' : 'en';
  const copy = copyFor(status, localized);
  if (status === 'ACTIVE' && workAccessDenied) {
    Object.assign(
      copy,
      localized === 'ar'
        ? {
            title: 'صلاحية العمل غير مفعّلة',
            body: 'لا يمكنك استقبال الأعمال حالياً. راجع حالة طلبك أو تواصل مع الدعم.',
            ctaLabel: 'العودة إلى التطبيقات',
          }
        : {
            title: 'Work access is not active',
            body: 'You cannot take work right now. Check your application status or contact support.',
            ctaLabel: 'Back to apps',
          },
    );
    copy.Icon = ShieldAlert;
    copy.haloBg = 'bg-amber-100';
    copy.haloText = 'text-amber-700';
  }
  const Icon = copy.Icon;

  const fontFamily = lang === 'ar' ? "'Cairo', 'Inter', sans-serif" : "'Inter', sans-serif";

  const handlePrimary = () => {
    if (copy.primaryCta === 'upgrade' && onContinueOnboarding) {
      onContinueOnboarding();
      return;
    }
    navigate('/select');
  };

  return (
    <div
      className={`flex flex-col items-center justify-center px-5 py-6 ${darkMode ? 'dark bg-slate-900' : 'bg-white'}`}
      style={{ minHeight: '100svh', fontFamily, direction: dir }}
      dir={dir}
      data-testid={`provider-status-${status.toLowerCase()}`}
    >
      {renewal ? (
        <Suspense
          fallback={<div role="status">{localized === 'ar' ? 'جارٍ التحميل…' : 'Loading…'}</div>}
        >
          <ProviderRenewalNotice
            pending={renewal === 'pending'}
            lang={localized}
            onOpen={() => navigate('/provider/verification')}
          />
        </Suspense>
      ) : (
        <div className="bg-gradient-to-br from-blue-600 via-indigo-600 to-purple-700 rounded-3xl px-6 py-7 mb-5 w-full max-w-sm relative overflow-hidden">
          <div className="absolute -top-6 -end-6 w-28 h-28 rounded-full bg-white/10" />
          <div className="relative flex items-start gap-4">
            <div
              className={`w-12 h-12 rounded-2xl ${copy.haloBg} flex items-center justify-center flex-shrink-0`}
            >
              <Icon size={24} className={copy.haloText} />
            </div>
            <div>
              <p className="text-white" style={{ fontSize: '18px', fontWeight: 800 }}>
                {copy.title}
              </p>
              <p className="text-white/75 mt-1.5" style={{ fontSize: '13px', lineHeight: '1.55' }}>
                {copy.body}
              </p>
            </div>
          </div>
        </div>
      )}

      <div className="w-full max-w-sm flex flex-col gap-3">
        <ProviderButton
          tone={renewal ? 'secondary' : 'primary'}
          shape="onboarding"
          size="block"
          data-testid="provider-status-primary"
          onClick={handlePrimary}
        >
          {copy.ctaLabel}
        </ProviderButton>
        {/* K06 — every state here tells the provider to contact support, so offer
            it. /provider/support is outside the workspace status gate. */}
        <ProviderButton
          tone="secondary"
          shape="onboarding"
          size="block"
          data-testid="provider-status-support"
          onClick={() => navigate('/provider/support')}
        >
          {lang === 'ar' ? 'تواصل مع الدعم' : 'Contact support'}
        </ProviderButton>
        {!renewal && canManageVerification && (
          <ProviderButton
            tone="secondary"
            shape="onboarding"
            size="block"
            data-testid="provider-status-verification"
            onClick={() => navigate('/provider/verification')}
          >
            {lang === 'ar' ? 'وثائق الهوية' : 'Identity documents'}
          </ProviderButton>
        )}
        <ProviderButton
          tone={renewal ? 'ghost' : 'secondary'}
          shape="onboarding"
          size="block"
          data-testid="provider-status-logout"
          onClick={async () => {
            try {
              await logout();
            } finally {
              navigate('/login', { replace: true, state: { app: 'provider' } });
            }
          }}
        >
          {lang === 'ar' ? 'تسجيل الخروج' : 'Sign out'}
        </ProviderButton>
      </div>
    </div>
  );
}
