import { isAxiosError } from 'axios';

type CapacityResponse = { error?: { code?: string; details?: { reason?: string } } };

// Only a rejected admission means the operation definitely did not start.
// A timeout or another 503 can have an unknown outcome.
export function isWriteCapacityError(error: unknown): boolean {
  if (!isAxiosError<CapacityResponse>(error)) return false;
  const response = error.response;
  return (
    response?.status === 503 &&
    response.data?.error?.code === 'DEPENDENCY_UNAVAILABLE' &&
    response.data.error.details?.reason === 'WRITE_CAPACITY'
  );
}

export const writeCapacityCopy = {
  ar: 'الخدمة مشغولة الآن. لم تُحفظ التغييرات. حاول مجددًا بعد بضع ثوانٍ.',
  en: 'The service is busy. Your changes were not saved. Try again in a few seconds.',
};
