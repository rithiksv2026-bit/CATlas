import {VtopConnector} from '../../src/connectors/vtop/vtopConnector.js';
import {extractAuthorizedIDX, extractCsrf, isVtopLoginMarkup} from '../../src/connectors/portalHtml.js';
import {MoodleClient, MoodleError} from '../../src/connectors/moodle/moodleClient.js';
import {MoodleConnector} from '../../src/connectors/moodle/moodleConnector.js';
import type {VerifiedTimetable} from '../../src/connectors/types.js';
import type {CompanionUpload} from '../../src/companion/types.js';
import {toCompanionEvents} from './toUpload.js';
import type {PortalAccounts} from './messages.js';

/** One read of a signed-in portal. Used by the extension's page scripts, its background page and the phone bookmark. */
export type ReadResult =
  | {state: 'signed_out'; /** Why the saved sign-in did not work. */ login?: 'rejected' | 'attended' | 'failed'}
  | {state: 'unknown_page'}
  | {state: 'failed'; message?: string}
  | {state: 'read'; /** Whose portal account this was. Compared on this device, never uploaded. */ account: string; upload: CompanionUpload; timetable?: VerifiedTimetable; accounts?: PortalAccounts};
type Started = () => void | Promise<unknown>;

/** The signed-in student's id on this page, or nothing when nobody is signed in. Needs no DOM, because the background worker has none. */
export function vtopAccount(html: string) {
  return extractCsrf(html) ? extractAuthorizedIDX(html) ?? undefined : undefined;
}
export function moodleAccount(host: string, html: string) {
  try { return String(new MoodleClient(host).identity(html).userId); } catch { return undefined; }
}

export async function readVtop(html: string, calendarDue: boolean, started: Started, wantAccounts = false): Promise<ReadResult> {
  const authorizedId = extractAuthorizedIDX(html), csrfToken = extractCsrf(html);
  if (!authorizedId || !csrfToken || isVtopLoginMarkup(html)) return {state: 'signed_out'};
  await started();
  const connector = new VtopConnector();
  // The browser uses the page's own cookies. This marker only tells the reader that a session exists.
  connector.setSession({source: 'vtop', cookies: 'browser', authorizedId, csrfToken, createdAt: new Date().toISOString()}, false, true);
  const result = await connector.sync({studentId: 'browser', deadlineAt: Date.now() + 90_000});
  if (result.errorClassification === 'AUTH_EXPIRED') return {state: 'signed_out'};
  const current = connector.getSession();
  // Six months for each calendar track is most of the traffic, and it rarely changes: read it once a day.
  if (current && calendarDue) await connector.syncAcademicCalendar(current, 45_000).catch(() => {});
  const accounts: PortalAccounts = {};
  if (wantAccounts && current) {
    const cache = {deadlineAt: Date.now() + 15_000};
    // VTOP publishes these for the student. Without them, LMS and VITOL only need their own sign-in.
    for (const source of ['lms', 'vitol'] as const) await connector.fetchPortalAccount(source, undefined, cache).then(account => { accounts[source] = account; }, () => {});
  }
  const report = connector.getStatusReport(), timetable = connector.getVerifiedTimetable();
  const byGroup = connector.getAcademicCalendarByGroup();
  const hasCalendar = Object.values(byGroup).some(entries => entries.length > 0);
  // A verified timetable is still useful when VTOP has not opened its exam page yet.
  if (!result.success && !timetable && !hasCalendar) return {state: 'failed', message: result.errorMessage};
  return {state: 'read', account: authorizedId, timetable, accounts, upload: {
    v: 1, source: 'vtop', host: 'vtopcc.vit.ac.in', partial: !result.success || result.isPartial,
    note: result.success ? report.lastErrorMessage : result.errorMessage,
    semesterId: timetable?.semesterId ?? report.semesterId, semesters: report.semesters ?? [],
    registrations: timetable?.registrations ?? [], events: toCompanionEvents(result.normalizedEvents),
    ...(hasCalendar ? {calendar: {
      groupId: connector.getAcademicCalendarGroupId(), groups: connector.getAcademicCalendarGroups(),
      byGroup: Object.fromEntries(Object.entries(byGroup).map(([id, entries]) => [id, entries.slice(0, 400)])),
    }} : {}),
  }};
}

/** The personal calendar was read in full. These only say that a course is not in, or not matched to, the VTOP timetable. */
const MAPPING_ONLY = /^(?:some assessments could not be mapped|some enrolled courses could not be matched|some shared course instructors|course instructor details)/;
function readingProblems(message = '') {
  const reasons = /^Connected; partial sync: (.*?)\. Previously/.exec(message)?.[1]?.split('; ') ?? [];
  return reasons.filter(reason => !MAPPING_ONLY.test(reason));
}

export async function readMoodle(source: 'lms' | 'vitol', host: string, html: string, timetable: VerifiedTimetable | undefined, started: Started): Promise<ReadResult> {
  let identity: {sesskey: string; userId: number};
  try { identity = new MoodleClient(host).identity(html); }
  catch (error) { return {state: error instanceof MoodleError && error.code === 'AUTH_EXPIRED' ? 'signed_out' : 'unknown_page'}; }
  await started();
  const connector = new MoodleConnector(source);
  connector.host = host;
  connector.setSession({source, cookies: 'browser', csrfToken: identity.sesskey, authorizedId: String(identity.userId), createdAt: new Date().toISOString()});
  const result = await connector.sync({studentId: 'browser', timetable, deadlineAt: Date.now() + 90_000});
  if (!result.success) return result.errorClassification === 'AUTH_EXPIRED' ? {state: 'signed_out'} : {state: 'failed', message: result.errorMessage};
  const problems = readingProblems(connector.getStatusReport().lastErrorMessage);
  return {state: 'read', account: String(identity.userId), upload: {
    v: 1, source, host, partial: problems.length > 0, note: problems.length ? `Some details are missing: ${problems.join('; ')}.`.slice(0, 500) : undefined,
    semesterId: timetable?.semesterId, events: toCompanionEvents(result.normalizedEvents),
  }};
}

/** Sign in once with the saved login. Stops before sending anything when the portal asks for a CAPTCHA or a code. */
export async function signInMoodle(host: string, login: {username: string; password: string}): Promise<'signed_in' | 'rejected' | 'attended' | 'failed'> {
  try { await new MoodleClient(host).login(login.username, login.password); return 'signed_in'; }
  catch (error) {
    if (!(error instanceof MoodleError)) return 'failed';
    if (error.code === 'CAPTCHA_REQUIRED') return 'attended';
    // A cookie or form-token problem says nothing about the password.
    return error.code === 'AUTH_EXPIRED' && !/cookie session|form token/.test(error.message) ? 'rejected' : 'failed';
  }
}
