import type {VerifiedTimetable} from '../../src/connectors/types.js';
import type {ReadResult} from './read.js';
import {portalUrls, sourceOf, type ConnectStatus, type ControlMessage, type PortalContext, type PortalMessage, type PortalStatus, type Source} from './messages.js';

declare const __CATLAS_API__: string;
declare const __CATLAS_ORIGINS__: string[];

const FRESH_MS = 30 * 60_000;
const REFRESH_MINUTES = 45;
const sources: Source[] = ['vtop', 'lms', 'vitol'];
interface Saved {token?: string; portals?: ConnectStatus['portals']; timetable?: VerifiedTimetable; vitolHost?: string; calendarAt?: number}
interface Working {opened?: Record<string, Source>; forced?: Source[]}

// Page scripts and content scripts must not be able to read the device token.
void chrome.storage.local.setAccessLevel?.({accessLevel: 'TRUSTED_CONTEXTS'});

const saved = () => chrome.storage.local.get(['token', 'portals', 'timetable', 'vitolHost', 'calendarAt']) as Promise<Saved>;
const working = () => chrome.storage.session.get(['opened', 'forced']) as Promise<Working>;

// Storage updates are read-modify-write, and three portals can report at the same moment.
let queue: Promise<unknown> = Promise.resolve();
function exclusive<T>(task: () => Promise<T>): Promise<T> {
  const next = queue.then(task, task);
  queue = next.catch(() => {});
  return next;
}

async function setPortal(source: Source, next: Omit<PortalStatus, 'at'>) {
  await exclusive(async () => {
    const {portals = {}} = await saved();
    portals[source] = {syncedAt: portals[source]?.syncedAt, count: portals[source]?.count, ...next, at: Date.now()};
    await chrome.storage.local.set({portals});
    const attention = sources.some(key => portals[key]?.state === 'signed_out' || portals[key]?.state === 'failed');
    await chrome.action.setBadgeBackgroundColor({color: '#c8321f'});
    await chrome.action.setBadgeText({text: attention ? '!' : ''});
  });
  await announce();
}

async function status(): Promise<ConnectStatus> {
  const {token, portals = {}} = await saved();
  return {linked: !!token, portals};
}
async function announce() {
  const message = {type: 'connect-status', status: await status()};
  const tabs = await chrome.tabs.query({url: __CATLAS_ORIGINS__.map(origin => origin + '/*')}).catch(() => []);
  for (const tab of tabs) if (tab.id !== undefined) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
}

async function api(path: string, body: unknown, token?: string) {
  const response = await fetch(__CATLAS_API__ + '/api/v1/companion/' + path, {
    method: 'POST', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(30_000),
    headers: {'Content-Type': 'application/json', ...(token ? {Authorization: 'Bearer ' + token} : {})}, body: JSON.stringify(body),
  });
  const data = await response.json().catch(() => null) as {success?: boolean; message?: string; token?: string; received?: number} | null;
  return {status: response.status, data};
}

async function pair(code: string) {
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome';
  const platform = /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'Mac' : /CrOS/.test(navigator.userAgent) ? 'ChromeOS' : 'Linux';
  try {
    const {data} = await api('claim', {code, label: `${browser} on ${platform}`});
    if (!data?.success || !data.token) return {success: false, message: data?.message ?? 'CATlas could not link this browser. Try again.'};
    const previous = (await saved()).token;
    await chrome.storage.local.set({token: data.token, portals: {}, calendarAt: 0});
    if (previous) void api('unlink', {}, previous).catch(() => {});
    void syncAll();
    return {success: true};
  } catch { return {success: false, message: 'CATlas is not reachable. Check your connection and try again.'}; }
}

async function unlink() {
  const {token} = await saved();
  if (token) await api('unlink', {}, token).catch(() => {});
  await chrome.storage.local.clear();
  await chrome.action.setBadgeText({text: ''});
  await announce();
  return {success: true};
}

/** Read each portal in a tab: an open one if there is one, otherwise a quiet background tab that closes itself. */
async function syncAll() {
  const {token, vitolHost = 'vitolcc.vit.ac.in'} = await saved();
  if (!token) return {success: false, message: 'Link this browser to CATlas first.'};
  await chrome.storage.session.set({forced: sources});
  await openPortal('vtop', portalUrls.vtop, ['https://vtopcc.vit.ac.in/vtop/*']);
  await openPortal('lms', portalUrls.lms, ['https://lms.vit.ac.in/*']);
  await openPortal('vitol', `https://${vitolHost}/my/`, [`https://${vitolHost}/*`]);
  return {success: true};
}
async function openPortal(source: Source, url: string, patterns: string[]) {
  await setPortal(source, {state: 'reading'});
  for (const tab of await chrome.tabs.query({url: patterns})) {
    if (tab.id === undefined) continue;
    try { await chrome.tabs.sendMessage(tab.id, {type: 'run'}); return; }
    catch { /* The tab was open before the extension was installed. Use a fresh one. */ }
  }
  const tab = await chrome.tabs.create({url, active: false});
  await exclusive(async () => {
    const {opened = {}} = await working();
    if (tab.id !== undefined) opened[tab.id] = source;
    await chrome.storage.session.set({opened});
  });
}
async function takeForced(source: Source) {
  return exclusive(async () => {
    const {forced = []} = await working();
    if (!forced.includes(source)) return false;
    await chrome.storage.session.set({forced: forced.filter(item => item !== source)});
    return true;
  });
}
async function finishTab(tabId: number | undefined, signedOut: boolean, source: Source) {
  if (tabId === undefined) return;
  const ours = await exclusive(async () => {
    const {opened = {}} = await working();
    if (!opened[tabId]) return false;
    delete opened[tabId];
    await chrome.storage.session.set({opened});
    return true;
  });
  if (!ours) return;
  if (!signedOut) { await chrome.tabs.remove(tabId).catch(() => {}); return; }
  // Leave the official sign-in page open for the student. CATlas never fills it in.
  const signIn = source === 'vtop' ? portalUrls.vtopSignIn : undefined;
  await chrome.tabs.update(tabId, {...(signIn ? {url: signIn} : {}), active: source === 'vtop'}).catch(() => {});
}

/** Save one upload and record what happened. */
async function save(source: Source, host: string, upload: Extract<PortalMessage, {type: 'upload'}>['upload'], token: string, timetable?: VerifiedTimetable) {
  try {
    const {status: code, data} = await api('ingest', upload, token);
    if (code === 401) {
      await chrome.storage.local.remove('token');
      await setPortal(source, {state: 'failed', message: 'This browser was unlinked. Link it again in CATlas.'});
    } else if (!data?.success) {
      await setPortal(source, {state: 'failed', message: data?.message ?? 'CATlas could not save this update. It will try again by itself.'});
    } else {
      await chrome.storage.local.set({
        ...(source === 'vtop' && timetable ? {timetable} : {}),
        ...(upload.calendar ? {calendarAt: Date.now()} : {}),
        ...(source === 'vitol' ? {vitolHost: host} : {}),
      });
      await setPortal(source, {state: upload.partial ? 'partial' : 'synced', syncedAt: Date.now(), count: data.received, message: upload.note});
    }
  } catch { await setPortal(source, {state: 'failed', message: 'CATlas is not reachable. Your last saved data is unchanged.'}); }
}

let reading: Promise<void> | undefined;
/** Runs on a timer while the browser is running. LMS and VITOL need no tab; VTOP is read only through a tab that is already open. */
function refresh() {
  reading ??= refreshPortals().catch(() => {}).finally(() => { reading = undefined; });
  return reading;
}
async function refreshPortals() {
  const {token, portals = {}, timetable, vitolHost = 'vitolcc.vit.ac.in'} = await saved();
  if (!token || !navigator.onLine) return;
  for (const tab of await chrome.tabs.query({url: ['https://vtopcc.vit.ac.in/vtop/*']})) {
    const sent = tab.id !== undefined && await chrome.tabs.sendMessage(tab.id, {type: 'run'}).then(() => true, () => false);
    if (sent) break;
  }
  for (const [source, host] of [['lms', 'lms.vit.ac.in'], ['vitol', vitolHost]] as const) {
    const last = portals[source];
    if (last?.state === 'synced' && last.syncedAt && Date.now() - last.syncedAt < FRESH_MS) continue;
    if (!await chrome.offscreen.hasDocument()) {
      await chrome.offscreen.createDocument({url: 'offscreen.html', reasons: [chrome.offscreen.Reason.DOM_PARSER], justification: 'Read assignment and quiz pages without opening a tab.'});
    }
    const result = await chrome.runtime.sendMessage({type: 'offscreen-read', source, host, timetable}) as ReadResult;
    if (result?.state === 'read') await save(source, host, result.upload, token);
    // A portal that was never used stays quiet. One that was working says that it needs a sign-in.
    else if (last?.syncedAt && result) await setPortal(source, {state: result.state === 'signed_out' ? 'signed_out' : 'failed', message: 'message' in result ? result.message : undefined});
  }
  await chrome.offscreen.closeDocument().catch(() => {});
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'refresh') void refresh(); });
const schedule = () => void chrome.alarms.get('refresh').then(alarm => { if (!alarm) void chrome.alarms.create('refresh', {delayInMinutes: 1, periodInMinutes: REFRESH_MINUTES}); });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);

async function onPortal(message: PortalMessage, sender: chrome.runtime.MessageSender): Promise<unknown> {
  const host = sender.url ? new URL(sender.url).hostname : '';
  // A page can only speak for the portal that it was loaded from.
  if (sourceOf(host) !== message.source || !sender.tab || sender.frameId !== 0) return {run: false};
  const {token, portals = {}, timetable, calendarAt = 0} = await saved();
  if (message.type === 'context') {
    if (!token) return {run: false} satisfies PortalContext;
    const forced = await takeForced(message.source);
    const last = portals[message.source];
    const fresh = !!last?.syncedAt && Date.now() - last.syncedAt < FRESH_MS && last.state === 'synced';
    return {run: forced || !fresh, forced, timetable, calendarDue: Date.now() - calendarAt > 24 * 60 * 60_000} satisfies PortalContext;
  }
  if (message.type === 'progress') {
    await setPortal(message.source, {state: message.state, message: message.message?.slice(0, 300)});
    if (message.state !== 'reading') await finishTab(sender.tab.id, message.state === 'signed_out', message.source);
    return {};
  }
  if (!token) return {};
  if (message.upload.source !== message.source || message.upload.host !== host) return {};
  await save(message.source, host, message.upload, token, message.timetable);
  await finishTab(sender.tab.id, false, message.source);
  return {};
}

async function onControl(message: ControlMessage) {
  switch (message.type) {
    case 'status': return status();
    case 'sync': return syncAll();
    case 'pair': return pair(String(message.code).slice(0, 24));
    case 'unlink': return unlink();
  }
}

chrome.runtime.onMessage.addListener((message: PortalMessage | ControlMessage, sender, reply) => {
  if (sender.id !== chrome.runtime.id) return false;
  const origin = sender.url ? new URL(sender.url).origin : '';
  const control = message.type === 'status' || message.type === 'sync' || message.type === 'pair' || message.type === 'unlink';
  if (control && origin !== location.origin && !__CATLAS_ORIGINS__.includes(origin)) return false;
  (control ? onControl(message) : onPortal(message, sender)).then(reply, () => reply({success: false}));
  return true;
});
