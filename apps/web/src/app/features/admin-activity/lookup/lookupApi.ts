import { isAxiosError } from 'axios';
import {
  isValidEntityCode,
  normalizeEntityCode,
  type ActivityRequest,
} from '@homeservicemarketplace/contracts';
import { api } from '@/lib/api';

export type LookupResult =
  | { status: 'success'; publicCode: string }
  | { status: 'empty' | 'bad_request' | 'unauthorized' | 'forbidden' | 'error' };

/** No raw response, identifier, exception or private fields escape this boundary. */
export async function lookupRequest(input: string, signal: AbortSignal): Promise<LookupResult> {
  const publicCode = normalizeEntityCode(input);
  if (!isValidEntityCode(publicCode, 'serviceRequest')) return { status: 'bad_request' };
  try {
    const { data, status } = await api.get<ActivityRequest | null>(
      '/v1/admin/activity/requests/' + encodeURIComponent(publicCode),
      { signal, timeout: 12_000 },
    );
    if (status === 204 || data === null) return { status: 'empty' };
    if (
      status !== 200 ||
      data.publicCode !== publicCode ||
      typeof data.id !== 'string' ||
      !data.id.trim()
    )
      return { status: 'error' };
    // Validate the request shape, but keep free text out of the live region.
    const title = data.title || data.service;
    if (typeof title !== 'string' || !title.trim()) return { status: 'error' };
    return { status: 'success', publicCode };
  } catch (error: unknown) {
    switch (isAxiosError(error) ? error.response?.status : undefined) {
      case 400:
        return { status: 'bad_request' };
      case 401:
        return { status: 'unauthorized' };
      case 403:
        return { status: 'forbidden' };
      case 404:
        return { status: 'empty' };
      default:
        return { status: 'error' };
    }
  }
}
