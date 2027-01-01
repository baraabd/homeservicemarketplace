// K02 — signup consent: copy, the non-secret draft, and the server's legal
// refusal reasons.

export const SIGNUP_CONSENT_COPY = {
  en: {
    statement:
      'I agree to the Terms of Service and acknowledge that I have read the Privacy Notice.',
    readTerms: 'Read the Terms of Service',
    readPrivacy: 'Read the Privacy Notice',
    loading: 'Loading the current terms…',
    loadFailed: 'The current terms could not be loaded, so sign-up cannot continue.',
    retry: 'Try again',
    reload: 'Reload this page',
    updateRequired:
      'Refresh this page to load the current terms and privacy notice before signing up.',
    closed: 'Sign-up opens once the terms and privacy notice are approved.',
    stale:
      'The terms or privacy notice changed while you were signing up. Please read the current version and tick the box again.',
  },
  ar: {
    statement: 'أوافق على شروط الخدمة وأقرّ بأنني اطّلعت على إشعار الخصوصية.',
    readTerms: 'قراءة شروط الخدمة',
    readPrivacy: 'قراءة إشعار الخصوصية',
    loading: 'جارٍ تحميل الشروط الحالية…',
    loadFailed: 'تعذّر تحميل الشروط الحالية، لذا لا يمكن متابعة التسجيل.',
    retry: 'إعادة المحاولة',
    reload: 'إعادة تحميل الصفحة',
    updateRequired: 'أعد تحميل الصفحة لقراءة النسخة الحالية من الشروط وإشعار الخصوصية قبل التسجيل.',
    closed: 'يُفتح التسجيل بعد اعتماد الشروط وإشعار الخصوصية.',
    stale:
      'تغيّرت الشروط أو إشعار الخصوصية أثناء تسجيلك. اقرأ الإصدار الحالي ثم حدّد المربع مجدداً.',
  },
} as const;

// Read the policy without leaving the form. Never persist contacts or consent.
export function clearSignupDraft(): void {
  try {
    window.sessionStorage.removeItem('hsm.signup.draft.v1');
  } catch {
    // Storage may be disabled.
  }
}

/** The server's 409 legal refusal reason, if this error is one. */
export function legalRefusalReason(
  err: unknown,
): 'LEGAL_VERSION_STALE' | 'LEGAL_ACCEPTANCE_CLOSED' | null {
  const response = (err as { response?: { status?: number; data?: unknown } } | null)?.response;
  if (response?.status !== 409) return null;
  const data = response.data as
    | { error?: { details?: { reason?: unknown } }; details?: { reason?: unknown } }
    | undefined;
  const reason = data?.error?.details?.reason ?? data?.details?.reason;
  return reason === 'LEGAL_VERSION_STALE' || reason === 'LEGAL_ACCEPTANCE_CLOSED' ? reason : null;
}
