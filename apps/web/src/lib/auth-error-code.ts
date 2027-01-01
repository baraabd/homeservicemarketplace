import type { AxiosError } from 'axios';

interface AuthErrorResponseShape {
  response?: {
    status?: number;
    data?: {
      error?: {
        code?: string;
      };
    };
  };
}

export interface ExtractedAuthError {
  code: string | null;
  status: number | null;
}

export function extractAuthError(err: unknown): ExtractedAuthError {
  const shaped = err as AxiosError | AuthErrorResponseShape | undefined;
  const response = (shaped as AuthErrorResponseShape | undefined)?.response;
  const status = typeof response?.status === 'number' ? response.status : null;
  const value = response?.data?.error?.code;
  const code = typeof value === 'string' && /^[A-Z][A-Z_]{1,63}$/u.test(value) ? value : null;
  return { code, status };
}
