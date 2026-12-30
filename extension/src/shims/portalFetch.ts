const MAX_BYTES = 4 * 1024 * 1024;
let portal = location.origin;
/** The extension's background page has its own origin, so it names the one portal that it is about to read. */
export function allowPortal(origin: string) {
  if (!/^https:\/\/(?:lms|vitolcc[12]?)\.vit\.ac\.in$/.test(origin)) throw new Error('PORTAL_ORIGIN_REJECTED');
  portal = origin;
}
export class PortalFetchError extends Error {
  constructor(message: string, readonly code: string) { super(message); }
}

/** Same-origin request from the student's own signed-in page. The browser attaches its cookies; this code never sees them. */
export async function portalFetch(url: URL, options: {method: string; body?: string; contentType?: string; timeoutMs: number}) {
  if (url.origin !== portal) throw new PortalFetchError('PORTAL_ORIGIN_REJECTED', 'EORIGIN');
  let response: Response, body: string;
  try {
    response = await fetch(url.href, {
      method: options.method, body: options.body, credentials: portal === location.origin ? 'same-origin' : 'include', cache: 'no-store', redirect: 'follow',
      headers: options.body === undefined ? undefined : {'Content-Type': options.contentType ?? 'application/x-www-form-urlencoded'},
      signal: AbortSignal.timeout(Math.max(1, Math.min(options.timeoutMs, 60_000))),
    });
    if (Number(response.headers.get('content-length') ?? 0) > MAX_BYTES) throw new PortalFetchError('UPSTREAM_RESPONSE_TOO_LARGE', 'ESIZE');
    body = await response.text();
    // A redirect must not end on another site.
    if (response.url && new URL(response.url).origin !== portal) throw new PortalFetchError('PORTAL_ORIGIN_REJECTED', 'EORIGIN');
  } catch (error) {
    if (error instanceof PortalFetchError) throw error;
    throw (error as Error).name === 'TimeoutError'
      ? new PortalFetchError('Request timed out', 'ETIMEDOUT') : new PortalFetchError('Network request failed', 'ECONNRESET');
  }
  if (body.length > MAX_BYTES) throw new PortalFetchError('UPSTREAM_RESPONSE_TOO_LARGE', 'ESIZE');
  const retryAfter = response.headers.get('retry-after');
  return {status: response.status, finalUrl: new URL(response.url || url.href), body, headers: retryAfter ? {'retry-after': retryAfter} : {}};
}
