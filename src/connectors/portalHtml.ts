import { Window } from 'happy-dom';

/**
 * Portal markup helpers shared by the server and the browser extension.
 * Nothing here may import Node modules.
 */

const TRANSIENT_HTTP_STATUSES = new Set([502, 503, 504]);
const TRANSIENT_NET_CODES = new Set(['ECONNRESET', 'EPIPE', 'EAI_AGAIN']);

export function isTransientHttpStatus(status: number): boolean {
  return TRANSIENT_HTTP_STATUSES.has(status);
}

export function isTransientNetError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  return typeof code === 'string' && TRANSIENT_NET_CODES.has(code);
}

export function mergeCookies(existing: string[], setCookieHeader: string | string[] | undefined): string[] {
  if (!setCookieHeader) return existing;
  const headers = Array.isArray(setCookieHeader) ? setCookieHeader : [setCookieHeader];
  const jar = [...existing];
  for (const h of headers) {
    const cookiePart = h.split(';')[0]?.trim();
    if (!cookiePart) continue;
    const name = cookiePart.split('=')[0]?.trim();
    if (!name) continue;
    const existingIdx = jar.findIndex((c) => c.startsWith(`${name}=`));
    const expires = h.match(/;\s*expires=([^;]+)/i)?.[1];
    const maxAge = h.match(/;\s*max-age=(-?\d+)\s*(?:;|$)/i)?.[1];
    if (maxAge !== undefined ? Number(maxAge) <= 0 : expires !== undefined && Date.parse(expires) <= Date.now()) {
      if (existingIdx >= 0) jar.splice(existingIdx, 1);
      continue;
    }
    if (existingIdx >= 0) {
      jar[existingIdx] = cookiePart;
    } else {
      jar.push(cookiePart);
    }
  }
  return jar;
}

export function inputValue(html: string, names: string[]): string | null {
  const allowed = new Set(names.map((n) => n.toLowerCase()));
  for (const tag of html.match(/<input\b[^>]*>/gi) || []) {
    const attributes = new Map<string, string>();
    for (const match of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
      attributes.set(match[1]!.toLowerCase(), match[2] ?? match[3] ?? match[4] ?? '');
    }
    if (names.some(n => [attributes.get('name'), attributes.get('id')].some(a => a?.toLowerCase() === n.toLowerCase()))) {
      return (attributes.get('value') || '').replace(/&amp;/g, '&').replace(/&#39;/g, "'").replace(/&quot;/g, '"') || null;
    }
  }
  return null;
}

export function extractCsrf(html: string): string | null {
  return inputValue(html, ['_csrf']);
}

export function visibleMarkup(html:string) {
  return html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1>/gi,' ');
}

export function studentLoginForm(html:string) {
  return (visibleMarkup(html).match(/<form\b[^>]*>[\s\S]*?<\/form>/gi) || []).find(form =>
    /<input\b[^>]*(?:name|id)\s*=\s*["']username["']/i.test(form) &&
    /<input\b[^>]*(?:name|id)\s*=\s*["']password["']/i.test(form));
}

/** Detect a real login page, not JavaScript or hidden error templates. */
export function isVtopLoginMarkup(html:string):boolean {
  const markup=visibleMarkup(html);
  if (extractAuthorizedIDX(markup) && extractCsrf(markup)) return false;
  const hasLoginForm = !!studentLoginForm(markup);
  if (!hasLoginForm && !/session\s*(?:has\s*)?expired/i.test(markup)) return false;
  const visible = visibleVtopResponse(markup);
  return (hasLoginForm && !!studentLoginForm(visible.html)) || /session\s*(?:has\s*)?expired/i.test(visible.text);
}

export function visibleVtopResponse(markup:string) {
  const window=new Window({settings:{disableJavaScriptEvaluation:true,disableJavaScriptFileLoading:true,disableCSSFileLoading:true,disableIframePageLoading:true,disableComputedStyleRendering:true}});
  try {
    const doc=new window.DOMParser().parseFromString(markup,'text/html');
    doc.querySelectorAll('[hidden], [aria-hidden="true"], .d-none, .modal:not(.show):not(.in), dialog:not([open])').forEach(element=>element.remove());
    doc.querySelectorAll('[style]').forEach(element=>{
      if (/display\s*:\s*none|visibility\s*:\s*hidden/i.test(element.getAttribute('style')||'')) element.remove();
    });
    return {html:doc.documentElement.outerHTML,text:doc.body.textContent};
  } finally {void window.happyDOM.close();}
}

/** The upstream supplies authorizedID/authorizedIDX; neither is the student's input. */
export function extractAuthorizedIDX(html: string): string | null {
  const studentAuthorizedId = inputValue(html, ['authorizedID', 'authorizedid']);
  if (studentAuthorizedId) return studentAuthorizedId;
  const idx = inputValue(html, ['authorizedIDX']);
  // authorizedIDX may be a boolean login marker rather than the identifier.
  if (!idx || /^(?:yes|no|true|false|0|1)$/i.test(idx)) return null;
  return idx;
}

