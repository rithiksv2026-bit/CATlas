import type {VerifiedTimetable} from '../../src/connectors/types.js';
import {readMoodle, readVtop} from './read.js';

declare const __CATLAS_API__: string;

/** Runs on a portal page when the student taps their CATlas bookmark. Nothing runs until that tap. */
const script = document.currentScript as HTMLScriptElement | null;
const token = script?.dataset.key ?? '';
script?.remove();

const sourceOf = (host: string) => host === 'vtopcc.vit.ac.in' ? 'vtop' : host === 'lms.vit.ac.in' ? 'lms' : /^vitolcc[12]?\.vit\.ac\.in$/.test(host) ? 'vitol' : undefined;
const marked = window as Window & {catlasReading?: boolean};
const box = document.createElement('div');
const text = document.createElement('p'), link = document.createElement('a'), close = document.createElement('button');
box.setAttribute('role', 'status');
box.style.cssText = 'position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;padding:14px 16px;border-radius:12px;background:#12282d;color:#f4f8f7;font:16px/1.4 system-ui,sans-serif;display:flex;gap:12px;align-items:center;max-width:520px;margin:auto';
text.style.cssText = 'margin:0;flex:1;color:inherit;font:inherit';
link.style.cssText = 'color:#64d3bb;font-weight:700;padding:10px 0;font-size:16px'; link.textContent = 'Open CATlas'; link.href = __CATLAS_API__ + '/dashboard'; link.hidden = true;
close.style.cssText = 'background:none;border:0;color:inherit;font-size:22px;min-width:44px;min-height:44px;cursor:pointer'; close.textContent = '\u00d7'; close.setAttribute('aria-label', 'Close');
close.onclick = () => box.remove();
box.append(text, link, close);
const say = (message: string, finished = false) => { text.textContent = message; link.hidden = !finished; };

const api = (path: string, body: unknown) => fetch(__CATLAS_API__ + '/api/v1/companion/' + path, {
  method: 'POST', credentials: 'omit', headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + token}, body: JSON.stringify(body),
}).then(async response => ({status: response.status, data: await response.json().catch(() => null)}));

async function run() {
  const source = sourceOf(location.hostname);
  if (!source) return say('Open VTOP, LMS or VITOL and sign in, then use this bookmark there.', true);
  const name = {vtop: 'VTOP', lms: 'LMS', vitol: 'VITOL'}[source];
  say(`Reading ${name}. Keep this page open.`);
  const context = await api('context', {});
  if (context.status === 401) return say('This bookmark was removed in CATlas. Make a new one in Sources.', true);
  const {timetable, calendarDue} = (context.data ?? {}) as {timetable?: VerifiedTimetable; calendarDue?: boolean};
  const html = document.documentElement.outerHTML;
  const result = source === 'vtop' ? await readVtop(html, calendarDue === true) : await readMoodle(source, location.hostname, html, timetable);
  if (result.state === 'signed_out') return say(`Sign in to ${name} on this page first, then use the bookmark again.`);
  if (result.state === 'unknown_page') return say(`Open your ${name} dashboard, then use the bookmark again.`);
  if (result.state === 'failed') return say(result.message ?? `${name} could not be read. Try again.`);
  const saved = await api('ingest', result.upload);
  if (!saved.data?.success) return say(saved.data?.message ?? 'CATlas could not save this. Try again.');
  const count = result.upload.events.length;
  say(`Saved ${count} ${source === 'vtop' ? count === 1 ? 'exam' : 'exams' : source === 'lms' ? count === 1 ? 'assignment' : 'assignments' : count === 1 ? 'quiz' : 'quizzes'} from ${name}.`, true);
}
if (!marked.catlasReading) {
  marked.catlasReading = true;
  document.body.append(box);
  run().catch(() => say('CATlas is not reachable from this page. Check your connection and try again.')).finally(() => { marked.catlasReading = false; });
}
