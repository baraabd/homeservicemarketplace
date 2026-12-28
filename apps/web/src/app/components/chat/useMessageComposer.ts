import { isWriteCapacityError, writeCapacityCopy } from '../../../lib/write-capacity';
import { IN_APP_ONLY } from './chat-guidance';
import { useId, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { containsExternalContact } from '@homeservicemarketplace/contracts';
import { authRequestScope } from '../../../lib/auth-session-boundary';
import { prepareChatSend, type ChatSend } from '../../../lib/chat/payload';
import { keyForSend, type SendAttempt } from '../../../lib/chat/send-attempt';
import { useLang } from '../../i18n/LanguageContext';

const MAX_LENGTH = 2000;

const errors = {
  en: {
    capacity: writeCapacityCopy.en,
    contact: IN_APP_ONLY.en,
    photo: 'Could not read this photo. Choose a JPEG or PNG up to 5 MB.',
    invalid: 'Enter a message with visible text.',
    missing: 'Conversation not found.',
    failed: 'Could not send the message. Please try again.',
  },
  ar: {
    capacity: writeCapacityCopy.ar,
    contact: IN_APP_ONLY.ar,
    photo: 'تعذّرت قراءة الصورة. اختر صورة JPEG أو PNG حتى ٥ ميغابايت.',
    invalid: 'اكتب رسالة تحتوي على نص ظاهر.',
    missing: 'لم يتم العثور على المحادثة.',
    failed: 'تعذّر إرسال الرسالة. حاول مرة أخرى.',
  },
};

const deliveryCopy = {
  en: { queued: 'Waiting for connection…', uploading: 'Uploading photo', sending: 'Sending…' },
  ar: { queued: 'بانتظار عودة الاتصال…', uploading: 'جارٍ رفع الصورة', sending: 'جارٍ الإرسال…' },
};

function deliveryStatus(
  lang: keyof typeof deliveryCopy,
  mutation: ComposerOptions['mutation'],
  photo: File | undefined,
  progress: number | undefined,
) {
  if (!mutation.isPending) return;
  const copy = deliveryCopy[lang];
  if (mutation.isPaused) return copy.queued;
  if (!photo || progress === 100) return copy.sending;
  if (progress === undefined) return copy.uploading + '…';
  return copy.uploading + ' ' + (progress / 100).toLocaleString(lang, { style: 'percent' });
}

function failureReason(error: unknown, photo?: File) {
  if (isWriteCapacityError(error)) return 'capacity';
  const response = isAxiosError<{ error?: { details?: { reason?: unknown } } }>(error)
    ? error.response
    : undefined;
  if (response?.status === 400 && response.data?.error?.details?.reason === 'EXTERNAL_CONTACT') {
    return 'contact';
  }
  if (photo && response && [400, 413, 415, 422].includes(response.status)) return 'photo';
  if (response?.status === 400) return 'invalid';
  return response?.status === 404 ? 'missing' : 'failed';
}

interface ComposerOptions {
  conversationId?: string | null;
  canReply?: boolean;
  mutation: {
    isPending: boolean;
    isPaused: boolean;
    mutate: (
      input: ChatSend,
      callbacks: { onSuccess: () => void; onError: (error: unknown) => void },
    ) => void;
  };
  refreshAccess: () => void;
  optimistic?: boolean;
}

/** Both roles validate before displaying a pending message. The API decides
 * access and validates again. A retry of an unacknowledged draft reuses its key. */
export function useMessageComposer({
  conversationId,
  canReply,
  mutation,
  refreshAccess,
  optimistic = false,
}: ComposerOptions) {
  const { lang } = useLang();
  const [draft, setDraft] = useState('');
  const [progress, setProgress] = useState<number>();
  const [selection, setSelection] = useState<{ room: typeof conversationId; file: File }>();
  const photo = selection?.room === conversationId ? selection?.file : undefined;
  const [failure, setFailure] = useState<keyof typeof errors.en | null>(null);
  const unacknowledged = useRef<SendAttempt | null>(null);
  const errorId = useId();
  const body = draft.trim() || (photo ? (lang === 'ar' ? 'صورة' : 'Photo') : '');
  const canSend = Boolean(
    conversationId && canReply && body && body.length <= MAX_LENGTH && !mutation.isPending,
  );

  const send = () => {
    if (!conversationId || !canSend) return;
    if (containsExternalContact(body)) {
      setFailure('contact');
      return;
    }

    setFailure(null);
    const idempotencyKey = keyForSend(unacknowledged.current, conversationId, body);
    unacknowledged.current = { conversationId, body, idempotencyKey };
    if (optimistic) setDraft('');
    setProgress(undefined);
    const submission = prepareChatSend(
      conversationId,
      { body, idempotencyKey, photo },
      setProgress,
    );
    mutation.mutate(submission, {
      onSuccess: () => {
        if (unacknowledged.current?.idempotencyKey !== idempotencyKey) return;
        unacknowledged.current = null;
        setSelection((current) => (current?.file === photo ? undefined : current));
        if (!optimistic) setDraft((current) => (current === draft ? '' : current));
      },
      onError: (error) => {
        if (submission.options._authScope !== authRequestScope()) {
          unacknowledged.current = null;
          setDraft('');
          setSelection(undefined);
          return;
        }
        if (isAxiosError(error) && error.response?.status === 403) refreshAccess();
        if (optimistic) setDraft((current) => current || draft);
        setFailure(failureReason(error, photo));
      },
    });
  };

  return {
    picker: {
      photo,
      disabled: mutation.isPending,
      change: (file?: File) => {
        unacknowledged.current = null;
        setSelection(file ? { room: conversationId, file } : undefined);
        setFailure(null);
      },
    },
    draft,
    maxLength: MAX_LENGTH,
    edit: (value: string) => {
      setDraft(value);
      setFailure(null);
    },
    send,
    canSend,
    delivery: deliveryStatus(lang, mutation, photo, progress),
    error: failure && errors[lang][failure],
    errorId: failure ? errorId : undefined,
    invalid: failure === 'contact' || failure === 'invalid',
  };
}
