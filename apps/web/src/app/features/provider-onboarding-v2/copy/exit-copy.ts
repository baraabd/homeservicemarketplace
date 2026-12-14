// Sprint 9B.28 — what a blocked exit says.
//
// docs/sprint-09b28/PROVIDER_ONBOARDING_PERSISTENCE_MOBILE_FIRST.md
//
// Every sentence here is shown INSTEAD of a navigation the provider asked for,
// so each one has to answer "why am I still on this screen?" and "what do I
// do?". A generic "something went wrong" fails both, and a silent navigation —
// which is what shipped — fails the provider worse.
//
// Key parity across `en` and `ar` is asserted by copy-parity.test.ts.

export type Lang = 'en' | 'ar';

export interface ExitCopy {
  signOut: string;
  signOutHome: string;
  signOutUnsaved: string;
  signOutWithoutPhoto: string;
  /** Shown on the exit control itself while the flush runs. */
  leaving: string;
  /** Heading of the blocked-exit notice. */
  blockedTitle: string;
  /** Body for a retryable server/network failure. */
  blockedError: string;
  /** Body for a failure the browser attributes to being offline. */
  blockedOffline: string;
  /** Body for a 409 — someone else advanced the draft. */
  blockedConflict: string;
  /** Body for "the draft never loaded", which retrying rarely fixes but
   *  reloading does. */
  blockedNotLoaded: string;
  retry: string;
  /** For a conflict: go and read what the other tab wrote before deciding. */
  reload: string;
  /** Abandon the exit and carry on editing. */
  stay: string;
  /** Body for a binary upload that failed. Retrying belongs to the uploader,
   *  which still has the file; the exit can only offer to go on without it. */
  blockedUpload: string;
  /** Leave WITHOUT the photo that failed. Explicit, and named for what it
   *  costs — "Leave" alone would not say the photo is the thing being given
   *  up. */
  discardUpload: string;
  leaveWithoutSaving: string;
}

const EN: ExitCopy = {
  signOut: 'Sign out',
  signOutHome: 'Sign out and return to app selection',
  signOutUnsaved: 'Sign out without saving changes',
  signOutWithoutPhoto: 'Sign out without the photo',
  leaving: 'Saving…',
  blockedTitle: 'Your changes are not saved yet',
  // Deliberately says the work is HELD. It is — it is still in the
  // coordinator's queue — and the provider's next decision depends on
  // believing it.
  blockedError:
    'Changes could not be saved. They remain on this page; retry or leave without saving.',
  blockedOffline:
    'You are offline. Changes remain here until the connection returns. Keep this page open.',
  blockedConflict:
    'Another tab or device changed this application. Reload to review the latest version.',
  blockedNotLoaded: 'The application has not loaded. Reload before saving or leaving.',
  retry: 'Try again',
  reload: 'Reload and review',
  stay: 'Keep editing',
  blockedUpload: 'Your photo upload failed. Keep editing to retry, or leave without the photo.',
  discardUpload: 'Leave without the photo',
  leaveWithoutSaving: 'Return to tasks without saving',
};

const AR: ExitCopy = {
  signOut: 'خروج',
  signOutHome: 'تسجيل الخروج والعودة لاختيار التطبيق',
  signOutUnsaved: 'تسجيل الخروج دون حفظ التغييرات',
  signOutWithoutPhoto: 'تسجيل الخروج دون الصورة',
  leaving: 'جارٍ الحفظ…',
  blockedTitle: 'لم يتم حفظ تغييراتك بعد',
  blockedError: 'تعذّر حفظ التغييرات. ما زالت هنا؛ حاول مجدداً أو عد دون حفظ.',
  blockedOffline: 'أنت غير متصل. تغييراتك باقية هنا. أبقِ الصفحة مفتوحة حتى يعود الاتصال.',
  blockedConflict: 'عُدّل الطلب من تبويب أو جهاز آخر. أعد التحميل لمراجعة أحدث نسخة.',
  blockedNotLoaded: 'لم يكتمل تحميل طلبك. أعد تحميل الصفحة قبل الحفظ أو المغادرة.',
  retry: 'حاول مرة أخرى',
  reload: 'أعد التحميل والمراجعة',
  stay: 'متابعة التحرير',
  blockedUpload: 'فشل رفع الصورة. تابع التحرير لإعادة المحاولة أو غادر بدونها.',
  discardUpload: 'المغادرة بدون الصورة',
  leaveWithoutSaving: 'العودة للمهام دون حفظ التغييرات',
};

export const EXIT_COPY: Record<Lang, ExitCopy> = { en: EN, ar: AR };
