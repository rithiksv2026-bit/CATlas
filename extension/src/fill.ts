import {send, type LoginReply, type Source} from './messages.js';

const learning = new WeakSet<HTMLFormElement>();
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

const names: Record<Source, string> = {vtop: 'VTOP', lms: 'LMS', vitol: 'VITOL'};
/** Moodle's own message for a wrong password. An expired form or cookie problem says nothing about the password. */
const refusedHere = () => /invalid login,? please try again|invalid username or password/i.test(document.body?.innerText ?? '');

function explain(form: HTMLFormElement, source: Source) {
  const note = document.createElement('p');
  note.setAttribute('role', 'alert');
  note.dataset.catlas = 'outdated';
  note.style.cssText = 'margin:0 0 16px;padding:12px 14px;border-radius:10px;background:#12282d;color:#f4f8f7;font:15px/1.45 system-ui,sans-serif;text-align:left';
  note.textContent = `CATlas could not fill this in, because your ${names[source]} password seems to have changed. Enter the right password, or reset it. CATlas will use the new one on this computer from now on.`;
  form.before(note);
}
/** Remembers what the student typed here, if the portal then accepts it. */
function learn(form: HTMLFormElement, source: 'lms' | 'vitol') {
  form.addEventListener('submit', event => {
    const {username, password} = signInForm() ?? {};
    // Scripts on the page must not be able to replace a saved password.
    if (event.isTrusted && username?.value && password?.value) void send({type: 'typed', source, username: username.value, password: password.value}).catch(() => {});
  }, {capture: true});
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
  if (found && source !== 'vtop' && !learning.has(found.form)) { learning.add(found.form); learn(found.form, source); }
  const {login, assist, outdated} = await send<LoginReply>({type: 'login', source, first: !found, refused: refusedHere()});
  // VTOP's first page only asks who is signing in. Go on to the student form, once, if CATlas opened this tab.
  if (student) { if (assist) HTMLFormElement.prototype.submit.call(student); return; }
  if (found && outdated && !document.querySelector('[data-catlas="outdated"]')) explain(found.form, source);
  if (!login || !found) return;
  put(found.username, login.username);
  put(found.password, login.password);
  found.form.querySelector<HTMLInputElement>('input[name*="captcha" i]:not([type="hidden"])')?.focus();
}
