import axios, { AxiosError, InternalAxiosRequestConfig } from 'axios';

export const api = axios.create({
  baseURL: '/api/v1',
  timeout: 15000,
  withCredentials: true,
});

export function readCookie(name: string): string | null {
  const match = document.cookie.split('; ').find((part) => part.startsWith(`${name}=`));
  return match ? decodeURIComponent(match.slice(name.length + 1)) : null;
}

export function getCsrfToken(): string {
  return readCookie('rp_csrf') || '';
}

api.interceptors.request.use((config: InternalAxiosRequestConfig) => {
  const method = (config.method || 'get').toUpperCase();
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    const csrf = getCsrfToken();
    if (csrf) config.headers.set('x-csrf-token', csrf);
  }
  return config;
});

type RetryConfig = InternalAxiosRequestConfig & { _retry?: boolean };

let refreshPromise: Promise<boolean> | null = null;

async function refreshSession(): Promise<boolean> {
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        // Rotating refresh token is carried in the HttpOnly rp_refresh cookie.
        const res = await api.post('/auth/refresh', {}, { _skipRefresh: true } as any);
        return Boolean(res.data?.success);
      } catch {
        window.dispatchEvent(new Event('rp:session-expired'));
        return false;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

api.interceptors.response.use(
  (response) => response,
  async (error: AxiosError<{ error?: { code?: string; message?: string } }>) => {
    const original = error.config as RetryConfig | undefined;
    const code = error.response?.data?.error?.code;
    const isAuthEndpoint = Boolean(original?.url?.includes('/auth/'));
    const skipRefresh = Boolean((original as any)?._skipRefresh);
    const canRefresh =
      error.response?.status === 401 &&
      !original?._retry &&
      !skipRefresh &&
      !isAuthEndpoint &&
      code !== 'SESSION_REVOKED' &&
      code !== 'REFRESH_REUSE';

    if (canRefresh && original) {
      original._retry = true;
      const ok = await refreshSession();
      if (ok) return api(original);
    }
    if (code === 'SESSION_REVOKED' || code === 'REFRESH_REUSE') {
      window.dispatchEvent(new Event('rp:session-expired'));
    }
    return Promise.reject(error);
  }
);

export function getApiError(err: unknown, fallback = 'Something went wrong. Please try again.'): string {
  if (axios.isAxiosError(err)) {
    const msg = err.response?.data?.error?.message;
    if (typeof msg === 'string' && msg.trim()) return msg;
    if (err.code === 'ERR_NETWORK') return 'Cannot connect to the RentPlus server. Please ensure the API is running.';
  }
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}
