import type { AxiosProgressEvent } from 'axios';
import { authRequestScope } from '../auth-session-boundary';
import type { SendMessageRequest } from '@homeservicemarketplace/contracts';

export type ChatDraft = SendMessageRequest & { photo?: File };

export function messagePayload(input: ChatDraft) {
  if (!input.photo) return input;
  const data = new FormData();
  data.set('body', input.body);
  if (input.idempotencyKey) data.set('idempotencyKey', input.idempotencyKey);
  data.set('photo', new File([input.photo], 'photo', { type: input.photo.type }));
  return data;
}

// Bind the room and session when Send is tapped. The API checks this scope
// before dispatch, including when a paused mutation resumes on reconnect.
export function prepareChatSend(
  conversationId: string,
  draft: ChatDraft,
  reportProgress: (progress: number) => void,
) {
  return {
    conversationId,
    draft,
    options: {
      _authScope: authRequestScope(),
      timeout: draft.photo ? 60_000 : 15_000,
      onUploadProgress: draft.photo
        ? ({ progress }: AxiosProgressEvent) => {
            if (progress !== undefined && Number.isFinite(progress)) {
              reportProgress(Math.round(progress * 100));
            }
          }
        : undefined,
    },
  };
}

export type ChatSend = ReturnType<typeof prepareChatSend>;
