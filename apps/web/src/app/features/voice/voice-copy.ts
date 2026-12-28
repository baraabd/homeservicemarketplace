import type { VoiceCalls, VoiceReason } from '../../../lib/voice/use-voice-calls';
import type { Lang } from '../../i18n/translations';

type CallCopy = {
  title: string;
  inApp: string;
  private: string;
  accept: string;
  decline: string;
  cancel: string;
  close: string;
  end: string;
  mute: string;
  muteShort: string;
  unmute: string;
  unmuteShort: string;
  muted: string;
  minimize: string;
  expand: string;
  hear: string;
  phase: Record<Exclude<VoiceCalls['phase'], 'idle' | 'ended'>, string>;
  reason: Record<VoiceReason, string>;
};

export const voiceCopy: Record<Lang, CallCopy> = {
  ar: {
    title: 'مكالمة صوتية',
    inApp: 'داخل التطبيق',
    private: 'يتيح الميكروفون للطرف الآخر سماعك دون إظهار رقم هاتفك.',
    accept: 'رد',
    decline: 'رفض',
    cancel: 'إلغاء الاتصال',
    end: 'إنهاء المكالمة',
    close: 'إغلاق',
    mute: 'كتم الميكروفون',
    muteShort: 'كتم',
    unmute: 'إلغاء الكتم عن الميكروفون',
    unmuteShort: 'إلغاء الكتم',
    muted: 'الميكروفون مكتوم',
    minimize: 'تصغير المكالمة',
    expand: 'عرض المكالمة',
    hear: 'اضغط لسماع الطرف الآخر',
    phase: {
      incoming: 'مكالمة واردة',
      preparing: 'جارٍ تجهيز الميكروفون…',
      outgoing: 'في انتظار الرد…',
      connecting: 'جارٍ توصيل الصوت…',
      active: 'المكالمة جارية',
    },
    reason: {
      unsupported: 'للمكالمات الصوتية، افتح التطبيق عبر اتصال آمن في متصفح حديث يدعم الميكروفون.',
      offline: 'انقطع الاتصال بالخادم. تحقّق من الإنترنت وحاول مجددًا.',
      busy: 'الطرف الآخر مشغول. حاول بعد قليل.',
      unavailable: 'الطرف الآخر غير متاح حاليًا.',
      'relay-unavailable': 'تعذّر الاتصال بخادم المكالمات. أعد المحاولة لاحقًا أو أرسل رسالة.',
      'relay-required': 'خادم المكالمات غير مهيّأ بعد. يمكنك استخدام الرسائل حاليًا.',
      forbidden: 'لم تعد المكالمات متاحة لهذا الطلب.',
      'microphone-denied': 'اسمح باستخدام الميكروفون من إعدادات الجهاز أو المتصفح، ثم أعد الاتصال.',
      'microphone-unavailable':
        'تعذّر تشغيل الميكروفون. تحقّق من توصيله وأغلق أي تطبيق آخر يستخدمه.',
      declined: 'رُفضت المكالمة.',
      'no-answer': 'انتهى وقت الرد.',
      failed: 'تعذّر توصيل الصوت. تحقّق من الشبكة وحاول مجددًا.',
      ended: 'انتهت المكالمة',
      'answered-elsewhere': 'تم الرد من جهاز أو نافذة أخرى.',
    },
  },
  en: {
    title: 'Voice call',
    inApp: 'In-app audio',
    private: 'The microphone lets the other person hear you without sharing your phone number.',
    accept: 'Answer',
    decline: 'Decline',
    cancel: 'Cancel call',
    end: 'End call',
    close: 'Close',
    mute: 'Mute microphone',
    muteShort: 'Mute',
    unmute: 'Unmute microphone',
    unmuteShort: 'Unmute',
    muted: 'Microphone muted',
    minimize: 'Minimize call',
    expand: 'Show call',
    hear: 'Tap to hear the other person',
    phase: {
      incoming: 'Incoming call',
      preparing: 'Preparing your microphone…',
      outgoing: 'Waiting for an answer…',
      connecting: 'Connecting audio…',
      active: 'Call in progress',
    },
    reason: {
      unsupported:
        'Open the app over a secure connection in a modern browser with microphone support.',
      offline: 'Connection lost. Check your internet connection and try again.',
      busy: 'The other person is busy. Try again later.',
      unavailable: 'The other person is unavailable right now.',
      'relay-unavailable': 'The call relay is unavailable. Try again later or send a message.',
      'relay-required': 'The call relay is not set up yet. You can still send a message.',
      forbidden: 'Calls are no longer available for this request.',
      'microphone-denied':
        'Allow microphone access in device or browser settings, then call again.',
      'microphone-unavailable':
        'Check that your microphone is connected and close other apps using it.',
      declined: 'Call declined.',
      'no-answer': 'No answer.',
      failed: 'Audio connection failed. Check your network and try again.',
      ended: 'Call ended',
      'answered-elsewhere': 'Answered on another device or tab.',
    },
  },
};
