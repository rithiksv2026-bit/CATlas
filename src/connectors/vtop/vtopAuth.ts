import {retryAfterAt} from '../retryAfter.js';
import crypto from 'node:crypto';
import { VTOP_HOST, makeHttpsRequest } from './vtopTransport.js';
import {
  extractAuthorizedIDX, extractCsrf, isTransientHttpStatus, isTransientNetError,
  mergeCookies, studentLoginForm, visibleMarkup, visibleVtopResponse,
} from '../portalHtml.js';

export { VTOP_HOST, VTOP_CA_BUNDLE, vtopHttpsAgent, makeHttpsRequest } from './vtopTransport.js';
export {
  extractAuthorizedIDX, inputValue, isTransientHttpStatus, isTransientNetError, isVtopLoginMarkup, mergeCookies, visibleVtopResponse,
} from '../portalHtml.js';

export interface VtopSessionState {
  cookies: string[];
  csrf: string;
  createdAt: number;
  loginAction?: string;
}

export interface VtopInitResult {
  sessionId: string;
  captchaImage: string;
  expiresAt: number;
}

export interface VtopAuthResult {
  success: boolean;
  authorizedID?: string;
  studentId?: string;
  cookies?: string;
  csrf?: string;
  studentName?: string;
  error?: string;
  message?: string;
}

// In-memory server-side session cache for in-flight VTOP logins
export const sessionMap = new Map<string, VtopSessionState>();

export function _setMockVtopSession(sessionId: string, state: VtopSessionState): void {
  sessionMap.set(sessionId, state);
}

// Periodic cleanup of expired auth attempts (> 10 mins)
setInterval(() => {
  const now = Date.now();
  for (const [id, s] of sessionMap.entries()) {
    if (now - s.createdAt > 10 * 60 * 1000) {
      sessionMap.delete(id);
    }
  }
}, 60 * 1000).unref();

function interactiveLoginForm(form:string) {
  return /\bg-recaptcha\b|\bname\s*=\s*["']gResponse["']/i.test(form) &&
    !/<input\b[^>]*(?:name|id)\s*=\s*["']captchaStr["']/i.test(form);
}

function vtopLoginFailure(html:string): VtopAuthResult | undefined {
  // Ignore hidden templates, closed modals, and status messages; they are not the response shown to the student.
  const text = (visibleVtopResponse(visibleMarkup(html)).text || '').replace(/\s+/g, ' ');
  if (/invalid\s*captcha|captcha\s*(?:is\s*)?(?:incorrect|invalid)/i.test(text)) {
    return {success:false,error:'INVALID_CAPTCHA',message:'VTOP rejected the CAPTCHA. Enter the characters from the new image.'};
  }
  if (/password\s*(?:(?:has|is)\s*)?expired/i.test(text)) {
    return {success:false,error:'PASSWORD_EXPIRED',message:'Your VTOP password expired. Change it on the official portal.'};
  }
  if (/invalid\s*(?:user\s*name|login\s*id|user\s*id|password|credentials|registration\s*(?:number|no\.?))|user\s*does\s*not\s*exist/i.test(text)) {
    return {success:false,error:'INVALID_CREDENTIALS',message:'VTOP rejected the username or password.'};
  }
  // Last, because VTOP's answer to a wrong password can come with a reCAPTCHA form.
  const form=studentLoginForm(html);
  if (form && interactiveLoginForm(form)) {
    return {success:false,error:'VTOP_INTERACTIVE_CHALLENGE',message:'VTOP requires an extra security check.'};
  }
}

/**
 * Step A: Initializes VTOP session, requests live CAPTCHA image, and caches ephemeral session.
 */
export class VtopLoginRateLimit extends Error {
  constructor(readonly retryAt:number) { super('VTOP_RATE_LIMITED'); }
}

function checkLoginAccess(response:Awaited<ReturnType<typeof makeHttpsRequest>>) {
  if (response.statusCode === 429) throw new VtopLoginRateLimit(retryAfterAt(response.headers['retry-after']));
  if (response.statusCode === 401 || response.statusCode === 403) throw new Error('VTOP_ACCESS_RESTRICTED');
}

type CaptchaStore = (id:string,state:VtopSessionState,expiresAt:number)=>Promise<void>;
export async function initVtopSession(store?: CaptchaStore): Promise<VtopInitResult> {
  return initVtopSessionAttempt(1, store);
}

async function makeHttpsGetWithRetry(
  urlPath: string,
  options: { headers?: Record<string, string>; timeoutMs?: number } = {}
) {
  const timeoutMs = options.timeoutMs || 10000;
  const deadline = Date.now() + timeoutMs;
  try {
    const res = await makeHttpsRequest(urlPath, options);
    if (!isTransientHttpStatus(res.statusCode) || deadline - Date.now() <= 350) return res;
  } catch (err) {
    if (!isTransientNetError(err) || deadline - Date.now() <= 350) throw err;
  }
  await new Promise((r) => setTimeout(r, 300));
  const remaining = deadline - Date.now();
  if (remaining <= 0) throw Object.assign(new Error('VTOP request timed out'), { code: 'ETIMEDOUT' });
  return makeHttpsRequest(urlPath, { ...options, timeoutMs: remaining });
}

async function initVtopSessionAttempt(attempt: number, store?: CaptchaStore): Promise<VtopInitResult> {
  let cookies: string[] = [];

  // Establish the university's ordinary login session before posting prelogin.
  // Preserve cookies on same-origin redirects; do not bypass access restrictions.
  let initialUrl = new URL('/vtop/login', `https://${VTOP_HOST}`);
  let r1 = await makeHttpsGetWithRetry(initialUrl.href);
  cookies = mergeCookies(cookies, r1.headers['set-cookie']);
  for (let redirects = 0; r1.statusCode >= 300 && r1.statusCode < 400 && r1.headers.location && redirects < 5; redirects++) {
    initialUrl = new URL(String(r1.headers.location), initialUrl);
    r1 = await makeHttpsGetWithRetry(initialUrl.href, {headers:{Cookie:cookies.join('; ')}});
    cookies = mergeCookies(cookies, r1.headers['set-cookie']);
  }
  checkLoginAccess(r1);
  if (r1.statusCode !== 200) throw new Error('VTOP_INITIAL_LOGIN_REJECTED');

  const csrf = extractCsrf(r1.body);
  if (!csrf) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('VTOP_INITIAL_CSRF_MISSING');
  }

  // 2. POST /vtop/prelogin/setup with _csrf & flag=VTOP
  const postData = new URLSearchParams({ _csrf: csrf, flag: 'VTOP' }).toString();
  const r2 = await makeHttpsRequest(
    '/vtop/prelogin/setup',
    {
      method: 'POST',
      headers: {
        Cookie: cookies.join('; '),
        'Content-Type': 'application/x-www-form-urlencoded',
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    },
    postData
  );
  checkLoginAccess(r2);
  cookies = mergeCookies(cookies, r2.headers['set-cookie']);

  // 3. Follow redirect loop (302 -> /vtop/init/page -> 302 -> /vtop/login)
  let pageWithCaptcha = r2;
  // UniCC explicitly loads the login page after prelogin setup.
  if (r2.statusCode === 200 && !studentLoginForm(r2.body)) {
    pageWithCaptcha = await makeHttpsGetWithRetry('/vtop/login', {headers:{Cookie:cookies.join('; ')}});
    cookies = mergeCookies(cookies, pageWithCaptcha.headers['set-cookie']);
  }
  let redirectCount = 0;
  let currentUrl = new URL(pageWithCaptcha === r2 ? '/vtop/prelogin/setup' : '/vtop/login', `https://${VTOP_HOST}`);
  let nextUrl = pageWithCaptcha.headers.location ? String(pageWithCaptcha.headers.location) : undefined;

  while (nextUrl && redirectCount < 5) {
    redirectCount++;
    currentUrl = new URL(nextUrl, currentUrl);
    pageWithCaptcha = await makeHttpsGetWithRetry(currentUrl.href, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    });
    cookies = mergeCookies(cookies, pageWithCaptcha.headers['set-cookie']);
    nextUrl = pageWithCaptcha.headers.location ? String(pageWithCaptcha.headers.location) : undefined;
  }

  checkLoginAccess(pageWithCaptcha);
  if (nextUrl || pageWithCaptcha.statusCode !== 200) throw new Error('VTOP_LOGIN_PAGE_REJECTED');
  const studentForm = studentLoginForm(pageWithCaptcha.body);
  if (!studentForm) throw new Error('VTOP_STUDENT_FORM_UNRECOGNIZED');
  if (interactiveLoginForm(studentForm)) {
    throw new Error('VTOP_INTERACTIVE_CHALLENGE_UNSUPPORTED: Complete this challenge on the official university portal.');
  }
  const action = studentForm.match(/<form\b[^>]*action=["']([^"']+)["']/i)?.[1] || '/vtop/login';
  const loginUrl = new URL(action, `https://${VTOP_HOST}/vtop/login`);
  if (loginUrl.origin !== `https://${VTOP_HOST}` || loginUrl.pathname !== '/vtop/login') throw new Error('VTOP_STUDENT_FORM_ACTION_REJECTED');

  // 4. Extract live CAPTCHA image and form CSRF token
  const captchaImgMatch =
    studentForm.match(/src=["'](data:image\/[^"']+)["']/i) ||
    pageWithCaptcha.body.match(/<img[^>]+src=["']([^"']+)["'][^>]*id=["']captchaImage["']/i) ||
    pageWithCaptcha.body.match(/<img[^>]+src=["']([^"']+)["'][^>]*button-addon2/i) ||
    pageWithCaptcha.body.match(/id=["']captchaBlock["'][\s\S]*?<img[^>]+src=["']([^"']+)["']/i);

  if (!captchaImgMatch || !captchaImgMatch[1]) {
    if (attempt < 2) {
      await new Promise((r) => setTimeout(r, 400));
      return initVtopSessionAttempt(attempt + 1, store);
    }
    throw new Error('VTOP_CAPTCHA_IMAGE_MISSING');
  }

  let captchaImage = captchaImgMatch[1];
  if (!captchaImage.startsWith('data:image')) {
    const imgUrl = captchaImage.startsWith('http')
      ? captchaImage
      : `https://${VTOP_HOST}${captchaImage.startsWith('/') ? '' : '/vtop/'}${captchaImage}`;

    const imgRes = await makeHttpsGetWithRetry(imgUrl, {
      headers: {
        Cookie: cookies.join('; '),
        Referer: `https://${VTOP_HOST}/vtop/login`,
      },
    });
    if (imgRes.statusCode !== 200) throw new Error('VTOP_CAPTCHA_IMAGE_UNAVAILABLE');
    cookies = mergeCookies(cookies, imgRes.headers['set-cookie']);
    const imageType = imgRes.rawBody.subarray(0,4).equals(Buffer.from([137,80,78,71])) ? 'png' : 'jpeg';
    captchaImage = `data:image/${imageType};base64,${imgRes.rawBody.toString('base64')}`;
  }

  const finalCsrf = extractCsrf(studentForm);
  if (!finalCsrf) throw new Error('VTOP_STUDENT_FORM_CSRF_MISSING');
  const sessionId = crypto.randomUUID();
  const createdAt = Date.now();
  const expiresAt = createdAt + 10 * 60 * 1000;

  const state = {
    cookies,
    csrf: finalCsrf,
    createdAt,
    loginAction: loginUrl.pathname + loginUrl.search,
  };
  if (store) {
    try { await store(sessionId, state, expiresAt); }
    catch { throw new Error('VTOP_CHALLENGE_STORAGE_FAILED'); }
  } else sessionMap.set(sessionId, state);

  return {
    sessionId,
    captchaImage,
    expiresAt,
  };
}

/**
 * Step B: Submits student credentials + user-solved CAPTCHA to VTOP.
 * ZERO password storage: password processed in-memory and discarded immediately.
 */
export async function authenticateVtop(
  sessionId: string,
  username: string,
  password: string,
  captchaStr: string,
  takeAttempt?: (id:string)=>Promise<VtopSessionState | undefined>
): Promise<VtopAuthResult> {
  const cached = takeAttempt ? await takeAttempt(sessionId) : sessionMap.get(sessionId);
  if (!takeAttempt) sessionMap.delete(sessionId);
  if (!cached || Date.now() - cached.createdAt > 10 * 60 * 1000) {
    return {
      success: false,
      error: 'SESSION_EXPIRED',
      message: 'VTOP login session expired. Please refresh the CAPTCHA and try again.',
    };
  }

  let currentCookies = [...cached.cookies];
  const postData = new URLSearchParams({
    _csrf: cached.csrf,
    username: username.trim(),
    password, // Passwords are exact; whitespace may be meaningful.
    captchaStr: captchaStr.trim(),
  }).toString();

  try {
    const loginRes = await makeHttpsRequest(
      cached.loginAction || '/vtop/login',
      {
        method: 'POST',
        headers: {
          Cookie: currentCookies.join('; '),
          'Content-Type': 'application/x-www-form-urlencoded',
          Referer: `https://${VTOP_HOST}/vtop/login`,
        },
      },
      postData
    );
    currentCookies = mergeCookies(currentCookies, loginRes.headers['set-cookie']);

    const visitedHtml: string[] = [loginRes.body];
    let destPage = loginRes;
    let destination = new URL(cached.loginAction || '/vtop/login', `https://${VTOP_HOST}`);
    let visitedLoginAgain = false;
    for (let redirects = 0; redirects < 6; redirects++) {
      if (![301, 302, 303, 307, 308].includes(destPage.statusCode)) break;
      const next = destPage.headers.location;
      if (typeof next !== 'string') break;
      const previousUrl = destination.href;
      destination = new URL(next, previousUrl);
      visitedLoginAgain = /^\/vtop\/login(?:\/|$)/i.test(destination.pathname);
      destPage = await makeHttpsRequest(destination.href, {
        headers: { Cookie: currentCookies.join('; '), Referer: previousUrl },
      });
      currentCookies = mergeCookies(currentCookies, destPage.headers['set-cookie']);
      visitedHtml.push(destPage.body);
    }

    if (destPage.statusCode === 429) {
      return {success:false,error:'VTOP_RATE_LIMITED',message:'VTOP is limiting sign-in requests. Try again later.'};
    }
    const pageHtml = visitedHtml.join('\n');
    const failure = vtopLoginFailure(pageHtml);
    if (failure) {
      return failure;
    }
    if (visitedLoginAgain || destPage.statusCode === 401 || destPage.statusCode === 403) {
      return { success:false,error:'AUTH_FAILED',message:'VTOP did not complete this sign-in. Use the new CAPTCHA and try again.' };
    }
    if (destPage.statusCode >= 500) {
      return { success:false,error:'UPSTREAM_ERROR',message:'VTOP could not process sign-in right now. Try again later.' };
    }
    if (destPage.statusCode >= 300) {
      return { success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP returned an unexpected sign-in response. Try again.' };
    }

    // The authenticated landing page already contains the session fields in the
    // UniCC flow. Do not repeat a protected-page request when it is conclusive.
    const authenticatedPage = (html: string) => !studentLoginForm(html) &&
      !!extractAuthorizedIDX(html) && !!extractCsrf(html) &&
      /student\s*(?:dashboard|profile)|sign\s*out|log\s*out/i.test(html);
    let verified = destPage;
    if (!authenticatedPage(destPage.body)) {
      verified = await makeHttpsRequest('/vtop/open/page', {
        headers: { Cookie: currentCookies.join('; '), Referer: `https://${VTOP_HOST}/vtop/login` },
      });
      currentCookies = mergeCookies(currentCookies, verified.headers['set-cookie']);
      // A successful HTTP response may be an application shell rather than the
      // authenticated student page. Check the second official page only when
      // the first response is inconclusive, never on a visible sign-in or denial.
      const visible = verified.statusCode === 200 ? visibleVtopResponse(verified.body).text : '';
      const inconclusiveShell = verified.statusCode === 200 &&
        !authenticatedPage(verified.body) &&
        !studentLoginForm(verified.body) &&
        !vtopLoginFailure(verified.body) &&
        !/access\s*(?:is\s*)?denied|not\s*authorized|unauthorized|forbidden|session\s*(?:has\s*)?expired|security\s*check/i.test(visible);
      if ([404,405].includes(verified.statusCode) || inconclusiveShell) {
        verified = await makeHttpsRequest('/vtop/content', {headers:{Cookie:currentCookies.join('; '),Referer:`https://${VTOP_HOST}/vtop/login`}});
        currentCookies = mergeCookies(currentCookies, verified.headers['set-cookie']);
      }
    }
    const location = String(verified.headers.location || '');
    const protectedHtml = verified.body;
    const looksLikeLogin = !!studentLoginForm(protectedHtml);
    const protectedMarker = /authorizedID(?:X)?|student\s*(?:dashboard|profile)|sign\s*out|log\s*out/i.test(protectedHtml);
    if (verified.statusCode !== 200 || /\/vtop\/login/i.test(location) || looksLikeLogin || !protectedMarker) {
      return vtopLoginFailure(protectedHtml) ?? { success:false,error:'PROTECTED_RESOURCE_REJECTED',message:'VTOP did not confirm your session. Use the new CAPTCHA and try again.' };
    }

    // Do not confuse the student registration ID with VTOP's authorized session field.
    // The latter is required for examination POSTs.
    const authorizedID = extractAuthorizedIDX(protectedHtml);
    if (!authorizedID) {
      return { success: false, error: 'AUTH_RESPONSE_UNRECOGNIZED', message: 'VTOP did not confirm the identity for this sign-in.' };
    }
    const newCsrf = extractCsrf(protectedHtml);
    if (!newCsrf) return {success:false,error:'AUTH_RESPONSE_UNRECOGNIZED',message:'VTOP did not confirm this sign-in session.'};

    // Extract student name if present
    let studentName: string | undefined;
    const nameMatch =
      pageHtml.match(/id=["']page-wrapper["'][\s\S]*?<h[1-4][^>]*>([^<]+)<\/h[1-4]>/i) ||
      pageHtml.match(/class=["'][^"']*user-profile[^"']*["'][\s\S]*?<span>([^<]+)<\/span>/i) ||
      pageHtml.match(/Welcome\s+([A-Za-z\s]+)/i);

    if (nameMatch && nameMatch[1]) {
      studentName = nameMatch[1].trim();
    }

    return {
      success: true,
      authorizedID,
      studentId: username.trim().toUpperCase(),
      cookies: currentCookies.join('; '),
      csrf: newCsrf,
      studentName,
    };
  } catch (err: any) {
    const detail = String(err?.code || err?.message || '');
    const category = /VTOP_REDIRECT_REJECTED/i.test(detail) ? 'UPSTREAM_REDIRECT_REJECTED'
      : /CERT|TLS|SSL|UNABLE_TO_VERIFY/i.test(detail) ? 'TLS_VERIFICATION_ERROR'
      : /TIMEOUT|ETIMEDOUT/i.test(detail) ? 'UPSTREAM_TIMEOUT'
      : 'UPSTREAM_ERROR';
    return {
      success: false,
      error: category,
      message: 'VTOP connection failed during authentication. Please retry using the official portal if the problem persists.',
    };
  }
}
