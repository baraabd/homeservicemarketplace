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
