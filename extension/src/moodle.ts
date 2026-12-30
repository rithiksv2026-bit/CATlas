import {MoodleClient, MoodleError} from '../../src/connectors/moodle/moodleClient.js';
import {MoodleConnector} from '../../src/connectors/moodle/moodleConnector.js';
import {send, sourceOf, type PortalContext} from './messages.js';
import {toCompanionEvents} from './toUpload.js';

let running = false;
/** The personal calendar was read in full. These only say that a course is not in, or not matched to, the VTOP timetable. */
const MAPPING_ONLY = /^(?:some assessments could not be mapped|some enrolled courses could not be matched|some shared course instructors|course instructor details)/;
function readingProblems(message = '') {
  const reasons = /^Connected; partial sync: (.*?)\. Previously/.exec(message)?.[1]?.split('; ') ?? [];
  return reasons.filter(reason => !MAPPING_ONLY.test(reason));
}
const source = sourceOf(location.hostname) as 'lms' | 'vitol';

async function run() {
  if (running) return;
  running = true;
  try {
    const context = await send<PortalContext>({type: 'context', source});
    if (!context.run) return;
    let identity: {sesskey: string; userId: number};
    try { identity = new MoodleClient(location.hostname).identity(document.documentElement.outerHTML); }
    catch (error) {
      const signedOut = error instanceof MoodleError && error.code === 'AUTH_EXPIRED';
      // Files, embeds and pop-ups carry no identity. Only a requested sync should mention that.
      if (!signedOut && !context.forced) return;
      await send({type: 'progress', source, state: signedOut ? 'signed_out' : 'failed', message: signedOut ? undefined : 'Open your dashboard on this portal, then sync again.'});
      return;
    }
    await send({type: 'progress', source, state: 'reading'});
    const connector = new MoodleConnector(source);
    connector.host = location.hostname;
    connector.setSession({source, cookies: 'browser', csrfToken: identity.sesskey, authorizedId: String(identity.userId), createdAt: new Date().toISOString()});
    const result = await connector.sync({studentId: 'browser', timetable: context.timetable, deadlineAt: Date.now() + 90_000});
    if (!result.success) {
      await send({type: 'progress', source, state: result.errorClassification === 'AUTH_EXPIRED' ? 'signed_out' : 'failed', message: result.errorMessage});
      return;
    }
    const problems = readingProblems(connector.getStatusReport().lastErrorMessage);
    await send({type: 'upload', source, upload: {
      v: 1, source, host: location.hostname, partial: problems.length > 0, note: problems.length ? `Some details are missing: ${problems.join('; ')}.`.slice(0, 500) : undefined,
      semesterId: context.timetable?.semesterId, events: toCompanionEvents(result.normalizedEvents),
    }});
  } catch {
    await send({type: 'progress', source, state: 'failed', message: 'This portal could not be read. Reload the page and try again.'}).catch(() => {});
  } finally { running = false; }
}

chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'run') void run();
});
void run();
