import type { ConversationSummary } from '@homeservicemarketplace/contracts';
import { participantLabel, type ChatViewer } from '../../../lib/chat/contact';
import { useVoiceCall } from '../../features/voice/useVoiceCall';
import { useLang } from '../../i18n/LanguageContext';

export function useConversationCall(viewer: ChatViewer) {
  const { lang } = useLang();
  const { available, busy, supported, startCall } = useVoiceCall();
  const ar = lang === 'ar';
  const reason = !supported
    ? ar
      ? 'استخدم متصفحًا يدعم الميكروفون وافتح التطبيق عبر HTTPS أو localhost.'
      : 'Use a browser with microphone support over HTTPS or localhost.'
    : busy
      ? ar
        ? 'أنهِ المكالمة الحالية أولًا.'
        : 'End your current call first.'
      : !available
        ? ar
          ? 'المكالمات بانتظار الاتصال بالخادم. يمكنك إرسال رسالة الآن.'
          : 'Waiting for a live connection for calls. You can still send a message.'
        : null;

  function call(conversationId: string, participant?: ConversationSummary['otherParticipant']) {
    if (reason) return;
    startCall({ conversationId, participantName: participantLabel(viewer, participant, lang) });
  }

  return {
    reason,
    call,
    callRoom: (conversation: ConversationSummary) =>
      call(conversation.id, conversation.otherParticipant),
    label: ar ? 'اتصال' : 'Call',
    note:
      reason ??
      (ar
        ? 'نستخدم الميكروفون للمكالمة دون إظهار رقم هاتفك.'
        : 'Calls use your microphone and keep your phone number private.'),
  };
}
