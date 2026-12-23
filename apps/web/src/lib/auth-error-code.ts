import type { AxiosError } from 'axios';

interface AuthErrorResponseShape {
  response?: {
    status?: number;
    data?: {
      error?: {
        code?: string;
        message?: string;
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
  const code = typeof response?.data?.error?.code === 'string' ? response.data.error.code : null;
  return { code, status };
}
