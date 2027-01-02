import {portalFetch} from './portalFetch.js';
export const VTOP_HOST = 'vtopcc.vit.ac.in';

/** Browser counterpart of src/connectors/vtop/vtopTransport.ts. */
export async function makeHttpsRequest(path: string, options: {method?: string; headers?: Record<string, string>; timeoutMs?: number} = {}, postData: string | null = null) {
  const target = new URL(path, `https://${VTOP_HOST}/`);
  const response = await portalFetch(target, {method: options.method ?? 'GET', body: postData ?? undefined, timeoutMs: options.timeoutMs ?? 10_000});
  const headers: Record<string, string | string[] | undefined> = {...response.headers};
  let statusCode = response.status;
  // fetch follows redirects itself. Report a bounce to the sign-in page as the redirect that it was.
  if (/^\/vtop\/login(?:\/|$)/i.test(response.finalUrl.pathname) && response.finalUrl.pathname !== target.pathname) {
    statusCode = 302;
    headers.location = '/vtop/login';
  }
  return {statusCode, headers, body: response.body, rawBody: undefined as never};
}
