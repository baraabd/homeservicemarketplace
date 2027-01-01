import { afterAll, afterEach, beforeAll } from 'vitest';
import { setupServer } from 'msw/node';
import { API_BASE_URL } from '@/lib/api';

export const code = 'R278K4M2P';
export const endpoint = API_BASE_URL + '/v1/admin/activity/requests/' + code;
export const record = {
  id: 'hidden-internal-key',
  publicCode: code,
  title: 'صيانة تكييف منزلي',
  service: 'تكييف وتبريد',
  description: 'private-description',
};
export const server = setupServer();
beforeAll(() => server.listen({ onUnhandledRequest: 'error' }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
