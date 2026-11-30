// Puts every plain fetch() GET to our API through the TanStack Query cache, so screens that load
// their own data get the same caching as screens written with useQuery. New screens should still
// use useQuery with apiClient.
//
// Deliberately cautious, because these screens expect fetch() to give them current data:
//  - identical requests in flight at the same moment share one network call;
//  - a stored answer is reused only on a *new* visit to a page, and only while younger than REUSE_MS.
//    Asking again after the page has opened (Refresh, Retry, polling) goes to the server;
//  - any save or delete empties the cache and refreshes the useQuery screens;
//  - only successful JSON answers are stored.
import type { QueryClient } from '@tanstack/react-query';

export const REUSE_MS = 30_000;
// Many screens ask for the same thing twice while opening (mount, then a debounced search effect).
export const OPENING_MS = 2_000;

type FetchInput = Parameters<typeof fetch>[0];
export type QueryManagedInit = RequestInit & { queryManaged?: boolean };

// Never cached: sign-in state, files, heartbeats, health.
const NEVER_CACHE = /^\/api\/(auth|activity|files|health|pusher|client-portal-auth)(\/|$)|\/export(\/|$)|download/;
// These POSTs change nothing a screen shows, so they must not empty the cache (the heartbeat is sent every minute).
const HARMLESS_WRITES = /^\/api\/(activity|pusher|client-error-report|user-preferences)(\/|$)/;

interface Stored { body: ArrayBuffer; status: number; statusText: string; headers: Array<[string, string]> }

class Uncacheable extends Error {
  constructor(public stored: Stored) {
    super('uncacheable response');
  }
}

const toResponse = (s: Stored) =>
  new Response(s.status === 204 || s.status === 304 ? null : s.body.slice(0), { status: s.status, statusText: s.statusText, headers: s.headers });

export function createQueryFetch(
  queryClient: QueryClient,
  originalFetch: typeof fetch,
  location: () => { origin: string; pathname: string },
) {
  let visit = 0;
  let visitPath = '';
  // When each request was first made during the current page visit.
  const usedInVisit = new Map<string, { visit: number; at: number }>();

  const currentVisit = () => {
    const { pathname } = location();
    if (pathname !== visitPath) {
      visitPath = pathname;
      visit += 1;
    }
    return visit;
  };

  const forgetEverything = () => {
    queryClient.removeQueries({ queryKey: ['http'] });
    usedInVisit.clear();
  };

  return async function queryFetch(input: FetchInput, init?: QueryManagedInit): Promise<Response> {
    if (typeof input !== 'string' && !(input instanceof URL)) return originalFetch(input, init);
    const { origin } = location();
    const url = new URL(String(input), origin);
    if (url.origin !== origin || !url.pathname.startsWith('/api/')) return originalFetch(input, init);

    const method = (init?.method || 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') {
      if (HARMLESS_WRITES.test(url.pathname)) return originalFetch(input, init);
      // Before, so nothing old is handed out while saving; after, so nothing fetched meanwhile is kept.
      forgetEverything();
      try {
        return await originalFetch(input, init);
      } finally {
        forgetEverything();
        void queryClient.invalidateQueries();
      }
    }

    // Already managed by useQuery, cancellable (live search), or never cacheable.
    if (method === 'HEAD' || init?.queryManaged || init?.signal || NEVER_CACHE.test(url.pathname)) return originalFetch(input, init);

    const headers = new Headers(init?.headers);
    const queryKey = ['http', url.pathname + url.search, headers.get('authorization') || ''];
    const hash = JSON.stringify(queryKey);
    const now = currentVisit();
    const seen = usedInVisit.get(hash);
    const askedAgain = seen?.visit === now && Date.now() - seen.at > OPENING_MS;
    if (seen?.visit !== now) usedInVisit.set(hash, { visit: now, at: Date.now() });
    const mustBeCurrent = init?.cache === 'no-store' || init?.cache === 'reload' || askedAgain;

    try {
      const stored = await queryClient.fetchQuery<Stored>({
        queryKey,
        staleTime: mustBeCurrent ? 0 : REUSE_MS,
        gcTime: 5 * 60_000,
        retry: false,
        queryFn: async () => {
          const response = await originalFetch(input, init);
          const result: Stored = {
            body: await response.arrayBuffer(),
            status: response.status,
            statusText: response.statusText,
            headers: [...response.headers.entries()],
          };
          // Errors and non-JSON answers reach the caller as they are, and are not kept.
          if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) throw new Uncacheable(result);
          return result;
        },
      });
      return toResponse(stored);
    } catch (error) {
      if (error instanceof Uncacheable) return toResponse(error.stored);
      throw error;
    }
  };
}
