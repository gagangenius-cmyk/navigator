import { describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { OPENING_MS, REUSE_MS, createQueryFetch } from '@/lib/queryFetch';

function setup() {
  let served = 0;
  const original = vi.fn(async (input: unknown, init?: RequestInit) => {
    const url = String(input);
    served += 1;
    if (url.includes('broken')) return new Response('{"error":"no"}', { status: 500, headers: { 'content-type': 'application/json' } });
    if (url.includes('csv')) return new Response('a,b', { headers: { 'content-type': 'text/csv' } });
    return new Response(JSON.stringify({ n: served, method: init?.method || 'GET' }), { headers: { 'content-type': 'application/json' } });
  });
  const place = { origin: 'http://crm.test', pathname: '/admin/leads' };
  const client = new QueryClient();
  const run = createQueryFetch(client, original as unknown as typeof fetch, () => place);
  const n = async (url: string, init?: RequestInit) => (await (await run(url, init)).json()).n as number;
  return { run, n, original, place, client };
}

describe('queryFetch', () => {
  it('shares one network call between identical requests in flight', async () => {
    const { n, original } = setup();
    expect(await Promise.all([n('/api/leads'), n('/api/leads'), n('/api/leads')])).toEqual([1, 1, 1]);
    expect(original).toHaveBeenCalledTimes(1);
  });

  it('goes to the server when asked again on a page that has finished opening', async () => {
    vi.useFakeTimers();
    try {
      const { n } = setup();
      expect(await n('/api/leads')).toBe(1);
      vi.advanceTimersByTime(500);
      expect(await n('/api/leads')).toBe(1);   // still opening
      vi.advanceTimersByTime(OPENING_MS);
      expect(await n('/api/leads')).toBe(2);   // refresh or poll
      expect(await n('/api/leads')).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('reuses the answer on coming back to a page, until it is too old', async () => {
    vi.useFakeTimers();
    try {
      const { n, place } = setup();
      expect(await n('/api/leads')).toBe(1);
      place.pathname = '/admin/clients';
      expect(await n('/api/leads')).toBe(1);
      vi.advanceTimersByTime(REUSE_MS + 1);
      place.pathname = '/admin/leads';
      expect(await n('/api/leads')).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps different queries apart and respects no-store', async () => {
    const { n, place } = setup();
    expect(await n('/api/leads?page=1')).toBe(1);
    expect(await n('/api/leads?page=2')).toBe(2);
    place.pathname = '/other';
    expect(await n('/api/leads?page=1', { cache: 'no-store' })).toBe(3);
  });

  it('empties the cache on a save, but not on a heartbeat', async () => {
    const { run, n, place } = setup();
    await n('/api/leads');                                    // 1
    await run('/api/activity/heartbeat', { method: 'POST' }); // 2
    place.pathname = '/a';
    expect(await n('/api/leads')).toBe(1);
    await run('/api/leads/5', { method: 'PUT' });             // 3
    place.pathname = '/b';
    expect(await n('/api/leads')).toBe(4);
  });

  it('never stores errors, files, sign-in calls or other sites', async () => {
    const { run, original, place } = setup();
    for (const url of ['/api/broken', '/api/report-csv', '/api/auth/me', 'https://elsewhere.test/api/x']) {
      const first = await run(url);
      place.pathname += 'x';
      await run(url);
      expect(first).toBeInstanceOf(Response);
    }
    expect(original).toHaveBeenCalledTimes(8);
    expect((await run('/api/broken')).status).toBe(500);
  });

  it('gives every caller its own readable response', async () => {
    const { run } = setup();
    const [a, b] = await Promise.all([run('/api/leads'), run('/api/leads')]);
    expect(await a.json()).toEqual(await b.json());
  });
});
