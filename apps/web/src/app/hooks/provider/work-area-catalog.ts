import type { AxiosError } from 'axios';

/** Country and city pickers have an explicit retry. Once an HTTP error has
 * exhausted its retry budget, keep the query out of unrelated realtime resyncs.
 * A lost connection can still recover on reconnect. */
export function workAreaCatalogOptions(ready = true) {
  return {
    enabled: ({ state }: { state: { error: AxiosError | null } }) =>
      ready && !state.error?.response,
    staleTime: 5 * 60_000,
    retry: (count: number, error: AxiosError) =>
      count < 1 && (!error.response || error.response.status >= 500),
    retryOnMount: false,
    refetchOnWindowFocus: false,
  };
}
