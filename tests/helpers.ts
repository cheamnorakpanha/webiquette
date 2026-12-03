import type { FetchLike } from '../src/core/http';

export type Route =
  | string
  | { status?: number; body?: string; headers?: Record<string, string> }
  | ((hit: number) => Response | Promise<Response>);

export interface FakeSite {
  fetch: FetchLike;
  /** URLs requested, in order. */
  requests: string[];
  /** User-Agent header of each request. */
  userAgents: string[];
}

export function html(body: string, title = 'Page'): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
}

export function links(...hrefs: string[]): string {
  return hrefs.map((href) => `<a href="${href}">${href}</a>`).join(' ');
}

/** An in-memory website: maps path (+ query) to a response. Unknown paths answer 404. */
export function fakeSite(routes: Record<string, Route>): FakeSite {
  const requests: string[] = [];
  const userAgents: string[] = [];
  const hits = new Map<string, number>();

  const fetch: FetchLike = async (url, init) => {
    init?.signal?.throwIfAborted();
    requests.push(url);
    userAgents.push(new Headers(init?.headers).get('user-agent') ?? '');

    const parsed = new URL(url);
    const key = parsed.pathname + parsed.search;
    const route = routes[key];
    const hit = (hits.get(key) ?? 0) + 1;
    hits.set(key, hit);

    if (route === undefined) return new Response('not found', { status: 404 });
    if (typeof route === 'function') return route(hit);
    if (typeof route === 'string') {
      return new Response(route, { headers: { 'content-type': 'text/html; charset=utf-8' } });
    }
    return new Response(route.body ?? null, {
      status: route.status ?? 200,
      headers: { 'content-type': 'text/html; charset=utf-8', ...route.headers },
    });
  };

  return { fetch, requests, userAgents };
}

export async function waitFor(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('waitFor: condition not met in time');
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
