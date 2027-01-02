import {send, type LoginReply, type Source} from './messages.js';

const visible = (element: HTMLElement) => element.getClientRects().length > 0 && getComputedStyle(element).visibility !== 'hidden';

/** The portal's own sign-in form, only when it is on screen and sends to the portal itself. */
export function signInForm(root: Document = document) {
  for (const form of root.forms) {
    const password = form.querySelector<HTMLInputElement>('input[type="password"]'), username = form.querySelector<HTMLInputElement>('input[name="username"]');
    if (!password || !username || !visible(password)) continue;
    // form.action can be shadowed by a field called "action".
    const target = new URL(form.getAttribute('action') || location.href, location.href);
    if (target.origin === location.origin) return {form, username, password};
  }
}
function put(input: HTMLInputElement, value: string) {
  if (input.value) return;
  input.value = value;
  for (const type of ['input', 'change']) input.dispatchEvent(new Event(type, {bubbles: true}));
}

/**
 * Puts the saved login into the official form and moves to the CAPTCHA. It never presses the sign-in button
 * and never reads or answers a CAPTCHA: that is the student's step.
 */
export async function fillSignIn(source: Source) {
  if (window.top !== window) return;
  const found = signInForm();
  const student = source === 'vtop' && !found ? [...document.forms].find(form =>
    new URL(form.getAttribute('action') || '/', location.href).href === location.origin + '/vtop/prelogin/setup' && form.querySelector<HTMLInputElement>('input[name="flag"]')?.value === 'VTOP') : undefined;
  if (!found && !student) return;
  const {login, assist} = await send<LoginReply>({type: 'login', source, first: !found});
  // VTOP's first page only asks who is signing in. Go on to the student form, once, if CATlas opened this tab.
  if (student) { if (assist) HTMLFormElement.prototype.submit.call(student); return; }
  if (!login || !found) return;
  put(found.username, login.username);
  put(found.password, login.password);
  found.form.querySelector<HTMLInputElement>('input[name*="captcha" i]:not([type="hidden"])')?.focus();
}
