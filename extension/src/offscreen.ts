import {readMoodle, type ReadResult} from './read.js';
import {allowPortal, portalFetch} from './shims/portalFetch.js';
import type {OffscreenRequest} from './messages.js';

/** Reads LMS or VITOL without opening a tab. The browser attaches the student's existing sign-in; this page never sees it. */
chrome.runtime.onMessage.addListener((message: OffscreenRequest, sender, reply) => {
  if (sender.id !== chrome.runtime.id || sender.tab || message?.type !== 'offscreen-read') return false;
  const {source, host, timetable} = message;
  (async (): Promise<ReadResult> => {
    allowPortal(`https://${host}`);
    const page = await portalFetch(new URL(`https://${host}/my/`), {method: 'GET', timeoutMs: 20_000});
    if (page.status !== 200) return {state: 'failed', message: 'This portal is not responding right now.'};
    return readMoodle(source, host, page.body, timetable, () => {});
  })().then(reply, () => reply({state: 'failed', message: 'This portal is not responding right now.'}));
  return true;
});
