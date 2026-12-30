import {VtopConnector} from '../../src/connectors/vtop/vtopConnector.js';
import {extractAuthorizedIDX, extractCsrf, isVtopLoginMarkup} from '../../src/connectors/portalHtml.js';
import type {VerifiedTimetable} from '../../src/connectors/types.js';
import type {CompanionUpload} from '../../src/companion/types.js';
import {portalUrls, send, type PortalContext} from './messages.js';
import {toCompanionEvents} from './toUpload.js';

let running = false;

async function run() {
  if (running) return;
  running = true;
  try {
    const context = await send<PortalContext>({type: 'context', source: 'vtop'});
    if (!context.run) return;
    const html = document.documentElement.outerHTML;
    const authorizedId = extractAuthorizedIDX(html), csrfToken = extractCsrf(html);
    if (!authorizedId || !csrfToken || isVtopLoginMarkup(html)) {
      await send({type: 'progress', source: 'vtop', state: 'signed_out'});
      return;
    }
    await send({type: 'progress', source: 'vtop', state: 'reading'});
    const connector = new VtopConnector();
    // The page's own cookies are used by the browser. This marker only tells the reader that a session exists.
    const session = {source: 'vtop' as const, cookies: 'browser', authorizedId, csrfToken, createdAt: new Date().toISOString()};
    connector.setSession(session, false, true);
    const result = await connector.sync({studentId: 'browser', deadlineAt: Date.now() + 90_000});
    if (result.errorClassification === 'AUTH_EXPIRED') {
      await send({type: 'progress', source: 'vtop', state: 'signed_out'});
      return;
    }
    const current = connector.getSession();
    // Six months for each calendar track is most of the traffic, and it rarely changes: read it once a day.
    if (current && context.calendarDue) await connector.syncAcademicCalendar(current, 45_000).catch(() => {});
    const report = connector.getStatusReport(), timetable = connector.getVerifiedTimetable();
    const byGroup = connector.getAcademicCalendarByGroup();
    const hasCalendar = Object.values(byGroup).some(entries => entries.length > 0);
    // A verified timetable is still useful when VTOP has not opened its exam page yet.
    if (!result.success && !timetable && !hasCalendar) {
      await send({type: 'progress', source: 'vtop', state: 'failed', message: result.errorMessage});
      return;
    }
    const upload: CompanionUpload = {
      v: 1, source: 'vtop', host: location.hostname, partial: !result.success || result.isPartial,
      note: result.success ? report.lastErrorMessage : result.errorMessage,
      semesterId: timetable?.semesterId ?? report.semesterId, semesters: report.semesters ?? [],
      registrations: timetable?.registrations ?? [], events: toCompanionEvents(result.normalizedEvents),
      ...(hasCalendar ? {calendar: {
        groupId: connector.getAcademicCalendarGroupId(), groups: connector.getAcademicCalendarGroups(),
        byGroup: Object.fromEntries(Object.entries(byGroup).map(([id, entries]) => [id, entries.slice(0, 400)])),
      }} : {}),
    };
    await send({type: 'upload', source: 'vtop', upload, timetable: timetable as VerifiedTimetable | undefined});
  } catch {
    await send({type: 'progress', source: 'vtop', state: 'failed', message: 'VTOP could not be read. Reload the page and try again.'}).catch(() => {});
  } finally { running = false; }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'run') void run();
});
if (location.href.startsWith(portalUrls.vtop.replace('/content', '/'))) void run();
