import { useMutation, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Gift } from 'lucide-react';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { useLang, LangToggle } from '../../i18n/LanguageContext';
import { ProviderCard, ProviderButton, ProviderContainer } from '../provider-ui';
import { invitationCode, submitProgram } from './programs';

export default function Invitation() {
  const code = invitationCode(useLocation().search);
  return code ? <ConfirmInvitation key={code} code={code} /> : <Navigate to="/provider" replace />;
}

function ConfirmInvitation({ code }: { code: string }) {
  const ar = useLang().lang === 'ar';
  const client = useQueryClient();
  const navigate = useNavigate();
  const claim = useMutation({
    mutationFn: () => submitProgram('claim', { code }),
    retry: false,
    networkMode: 'always',
    onSuccess: () => void client.invalidateQueries({ queryKey: ['provider', 'programs'] }),
  });
  const denied =
    isAxiosError(claim.error) &&
    [400, 403, 404, 409, 422].includes(claim.error.response?.status ?? 0);
  return (
    <main className="grid min-h-dvh place-items-center bg-pv-bg py-6 text-pv-text">
      <ProviderContainer className="space-y-3">
        <div className="flex justify-end">
          <LangToggle />
        </div>
        <ProviderCard className="space-y-4 p-5 md:p-8">
          <Gift size={32} className="text-pv-accent" aria-hidden />
          <h1 className="text-pv-display font-bold">
            {ar ? 'دعوة إلى بأمرك' : 'An invitation to BAmrak'}
          </h1>
          {claim.isSuccess ? (
            <p role="status">
              {ar
                ? 'تم قبول الدعوة. يمكنك الآن متابعة ملفك.'
                : 'Invitation accepted. You can continue to your profile.'}
            </p>
          ) : (
            <>
              <p>
                {ar ? 'رمز الدعوة' : 'Invitation code'}{' '}
                <bdi dir="ltr" className="font-mono font-bold">
                  {code}
                </bdi>
              </p>
              <p className="text-pv-body leading-relaxed text-pv-muted">
                {ar
                  ? 'قبول الدعوة يربط حسابك بالمهني الذي دعاك. قد يحصل على مكافأة بعد اعتمادك وإتمام أول حجز مؤهل. يمكنك المتابعة من دون الدعوة.'
                  : 'Accepting links your account to the professional who invited you. They may earn a reward after your approval and first eligible booking. You can also continue without accepting.'}
              </p>
              {claim.isError && (
                <p role="alert" className="text-pv-danger">
                  {denied
                    ? ar
                      ? 'تعذّر استخدام الدعوة. يلزم رمز صالح وحساب جديد لم تُقبل له دعوة سابقًا، خلال أول سبعة أيام وقبل الاعتماد.'
                      : 'Invitations require a valid code and a new account within seven days of signup, before approval. Only one invitation is allowed.'
                    : ar
                      ? 'تعذّر تأكيد الدعوة. تحقّق من الاتصال ثم أعد المحاولة.'
                      : 'Could not confirm your invitation. Check your connection and retry.'}
                </p>
              )}
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {!claim.isSuccess && !denied && (
              <ProviderButton disabled={claim.isPending} onClick={() => claim.mutate()}>
                {claim.isPending
                  ? ar
                    ? 'جارٍ التأكيد…'
                    : 'Confirming…'
                  : ar
                    ? 'قبول الدعوة'
                    : 'Accept invitation'}
              </ProviderButton>
            )}
            <ProviderButton
              tone={claim.isSuccess || denied ? 'primary' : 'secondary'}
              disabled={claim.isPending}
              onClick={() => navigate('/provider', { replace: true })}
            >
              {claim.isSuccess
                ? ar
                  ? 'متابعة'
                  : 'Continue'
                : ar
                  ? 'متابعة دون دعوة'
                  : 'Continue without invitation'}
            </ProviderButton>
          </div>
        </ProviderCard>
      </ProviderContainer>
    </main>
  );
}
