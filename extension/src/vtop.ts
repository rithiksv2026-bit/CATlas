import {readVtop, vtopAccount} from './read.js';
import {fillSignIn} from './fill.js';
import {send, type PortalContext} from './messages.js';

let running = false;
const source = 'vtop' as const;

async function run() {
  if (running) return;
  running = true;
  try {
    const account = vtopAccount(document.documentElement.outerHTML);
    if (account) await send({type: 'signed_in', source, account});
    const context = await send<PortalContext>({type: 'context', source});
    if (!context.run) return;
    const started = () => send({type: 'progress', source, state: 'reading'});
    const result = await readVtop(document.documentElement.outerHTML, context.calendarDue === true, started, context.accounts === true);
    if (result.state === 'read' && Object.keys(result.accounts ?? {}).length) await send({type: 'accounts', source, account: result.account, accounts: result.accounts!});
    if (result.state === 'read') await send({type: 'upload', source, account: result.account, upload: result.upload, timetable: result.timetable});
    // Files, embeds and pop-ups carry no identity. Only a requested sync should mention that.
    else if (result.state !== 'unknown_page') await send({type: 'progress', source, state: result.state, message: 'message' in result ? result.message : undefined, forced: context.forced});
    else if (context.forced) await send({type: 'progress', source, state: 'failed', message: 'Open your dashboard on this portal, then sync again.'});
  } catch {
    await send({type: 'progress', source, state: 'failed', message: 'This portal could not be read. Reload the page and try again.'}).catch(() => {});
  } finally { running = false; }
}

const start = () => run().then(() => fillSignIn(source)).catch(() => {});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'run') void start();
});
void start();
