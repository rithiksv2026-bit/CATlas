import type {VerifiedTimetable} from '../../src/connectors/types.js';
import {CredentialVault, indexedDbStorage} from '../../src/vault/credentialVault.js';
import {vtopAccount, type ReadResult} from './read.js';
import {sessionPin} from './sessionPin.js';
import {isSignInPage, portalUrls, sourceOf, type ConnectStatus, type ControlMessage, type LoginReply, type OffscreenRequest, type PortalContext, type PortalMessage, type PortalStatus, type Source} from './messages.js';

declare const __CATLAS_API__: string;
declare const __CATLAS_ORIGINS__: string[];

const FRESH_MS = 30 * 60_000;
const REFRESH_MINUTES = 45;
// VTOP signs out an idle student. While this browser is open, CATlas counts as activity for a working day after the last visit.
const AWAKE_MINUTES = 5;
const AWAKE_MS = 8 * 60 * 60_000;
const TYPED_MS = 5 * 60_000;
const sources: Source[] = ['vtop', 'lms', 'vitol'];
interface Saved {token?: string; workspace?: string; /** Fingerprints of the portal accounts that this link reads. */ accounts?: Record<string, string>; portals?: ConnectStatus['portals']; timetable?: VerifiedTimetable; vitolHost?: string; calendarAt?: number; /** Portals that refused the saved login. It is not tried again until it changes. */ rejected?: Source[]; /** The student deleted the saved sign-ins, so VTOP's published ones are not collected again. */ autofillOff?: boolean}
interface Working {opened?: Record<string, Source>; forced?: Source[]; /** LMS and VITOL wait for VTOP's timetable. */ afterVtop?: boolean; signInTab?: number; /** When the student last opened a signed-in VTOP page. */ vtopUsed?: number; /** Just typed on a portal's sign-in page. Memory only. */ typed?: {source: Source; tab: number; at: number; username: string; password: string}}
const vault = new CredentialVault(indexedDbStorage(), sessionPin);

// Page scripts and content scripts must not be able to read the device token.
void chrome.storage.local.setAccessLevel?.({accessLevel: 'TRUSTED_CONTEXTS'});

const saved = () => chrome.storage.local.get(['token', 'workspace', 'accounts', 'portals', 'timetable', 'vitolHost', 'calendarAt', 'rejected', 'autofillOff']) as Promise<Saved>;
const working = () => chrome.storage.session.get(['opened', 'forced', 'afterVtop', 'signInTab', 'vtopUsed', 'typed']) as Promise<Working>;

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
  const {token, workspace, portals = {}} = await saved();
  return {linked: !!token, workspace, vault: (await vault.status()).state, portals};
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
  const data = await response.json().catch(() => null) as {success?: boolean; message?: string; token?: string; workspace?: string; received?: number} | null;
  return {status: response.status, data};
}

async function pair(code: string) {
  const browser = /Edg\//.test(navigator.userAgent) ? 'Edge' : 'Chrome';
  const platform = /Windows/.test(navigator.userAgent) ? 'Windows' : /Mac/.test(navigator.userAgent) ? 'Mac' : /CrOS/.test(navigator.userAgent) ? 'ChromeOS' : 'Linux';
  try {
    const {data} = await api('claim', {code, label: `${browser} on ${platform}`});
    if (!data?.success || !data.token) return {success: false, message: data?.message ?? 'CATlas could not link this browser. Try again.'};
    const previous = (await saved()).token;
    // The new link may belong to another student who uses this browser, so the old link's timetable and sign-ins go with it.
    if (previous) { await forgetStudent(); }
    await chrome.storage.local.set({token: data.token, workspace: data.workspace, portals: {}, calendarAt: 0});
    if (previous) { void api('unlink', {}, previous).catch(() => {}); }
    void syncAll();
    return {success: true};
  } catch { return {success: false, message: 'CATlas is not reachable. Check your connection and try again.'}; }
}

/** Everything about one student, including what is only in memory. */
async function forgetStudent() {
  await chrome.storage.local.clear();
  await chrome.storage.session.clear();
  await vault.clear();
}

async function unlink() {
  const {token} = await saved();
  if (token) await api('unlink', {}, token).catch(() => {});
  await forgetStudent();
  await chrome.action.setBadgeText({text: ''});
  await announce();
  return {success: true};
}

/** VTOP first, because its timetable decides which LMS and VITOL courses are read in detail. */
async function syncAll() {
  if (!(await saved()).token) return {success: false, message: 'Link this browser to CATlas first.'};
  await chrome.storage.session.set({afterVtop: true});
  // If VTOP never answers, the other portals still get their turn.
  await chrome.alarms.create('after-vtop', {delayInMinutes: 2});
  await setPortal('lms', {state: 'reading'});
  await setPortal('vitol', {state: 'reading'});
  await openPortal('vtop', portalUrls.vtop, ['https://vtopcc.vit.ac.in/vtop/*']);
  return {success: true};
}
async function afterVtop() {
  const due = await exclusive(async () => {
    const {afterVtop: waiting} = await working();
    await chrome.storage.session.remove('afterVtop');
    return !!waiting;
  });
  if (due) { await chrome.alarms.clear('after-vtop'); await readPortals(true); }
}
/** Read a portal in a tab: an open one if there is one, otherwise a quiet background tab that closes itself. */
async function openPortal(source: Source, url: string, patterns: string[]) {
  await exclusive(async () => { const {forced = []} = await working(); await chrome.storage.session.set({forced: [...new Set([...forced, source])]}); });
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
/** The student closed a tab that this extension was still reading. */
chrome.tabs.onRemoved.addListener(tabId => void (async () => {
  if ((await working()).typed?.tab === tabId) await chrome.storage.session.remove('typed');
  const source = await exclusive(async () => {
    const {opened = {}} = await working(), found = opened[tabId];
    if (found) { delete opened[tabId]; await chrome.storage.session.set({opened}); }
    return found;
  });
  if (!source) return;
  if ((await saved()).portals?.[source]?.state === 'reading') await setPortal(source, {state: 'failed', message: 'Its tab was closed before CATlas could read it. Sync again.'});
  if (source === 'vtop') void afterVtop();
})());
async function takeForced(source: Source) {
  return exclusive(async () => {
    const {forced = []} = await working();
    if (!forced.includes(source)) return false;
    await chrome.storage.session.set({forced: forced.filter(item => item !== source)});
    return true;
  });
}
async function finishTab({id: tabId, url = ''}: chrome.tabs.Tab, signedOut: boolean, source: Source, forced = false) {
  if (tabId === undefined) return;
  const ours = await exclusive(async () => {
    const {opened = {}} = await working();
    if (!opened[tabId]) return false;
    delete opened[tabId];
    await chrome.storage.session.set({opened});
    return true;
  });
  if (!signedOut) { if (ours) await chrome.tabs.remove(tabId).catch(() => {}); return; }
  // Leave the official sign-in page open. VTOP comes to the front, because only the student can answer its CAPTCHA.
  if (source !== 'vtop' || !(ours || forced)) return;
  await chrome.storage.session.set({signInTab: tabId});
  await chrome.tabs.update(tabId, {...(/\/vtop\/login/.test(url) ? {} : {url: portalUrls.vtopSignIn}), active: true}).catch(() => {});
}

/** One link reads one student. Someone else who signs in to a portal in this browser must not land in that student's CATlas. */
async function sameStudent(source: Source, host: string, account: string) {
  // VITOL moves to another address, with another account, between semesters.
  const name = source === 'vitol' ? host : source;
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`${name}:${account}`));
  const print = [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2, '0')).join('');
  const same = await exclusive(async () => {
    const {accounts = {}} = await saved();
    if (!accounts[name]) await chrome.storage.local.set({accounts: {...accounts, [name]: print}});
    return !accounts[name] || accounts[name] === print;
  });
  if (!same) await setPortal(source, {state: 'failed', message: `Another ${source.toUpperCase()} account is signed in, so nothing was saved. Sign in with your own. If this is yours, unlink this browser and link it again.`});
  return same;
}

/** Save one upload and record what happened. */
async function save(source: Source, host: string, upload: Extract<PortalMessage, {type: 'upload'}>['upload'], token: string, timetable?: VerifiedTimetable) {
  try {
    const {status: code, data} = await api('ingest', upload, token);
    // A read that began before this browser was linked again says nothing about the new link.
    if (code === 401 && (await saved()).token !== token) return;
    if (code === 401) {
      // The student removed this browser in CATlas, perhaps because it is lost. Its saved sign-ins go too.
      await chrome.storage.local.remove(['token', 'workspace', 'accounts', 'timetable', 'vitolHost', 'calendarAt', 'rejected', 'autofillOff']);
      await chrome.storage.session.clear();
      await vault.clear();
      await setPortal(source, {state: 'failed', message: 'This browser was unlinked. Link it again in CATlas.'});
    } else if (!data?.success) {
      await setPortal(source, {state: 'failed', message: data?.message ?? 'CATlas could not save this update. It will try again by itself.'});
    } else {
      const rows = (value?: VerifiedTimetable) => JSON.stringify(value && [value.semesterId, value.registrations]);
      if (source === 'vtop' && timetable && rows(timetable) !== rows((await saved()).timetable)) await chrome.storage.session.set({afterVtop: true});
      await chrome.storage.local.set({
        ...(source === 'vtop' && timetable ? {timetable} : {}),
        ...(upload.calendar ? {calendarAt: Date.now()} : {}),
        ...(source === 'vitol' ? {vitolHost: host} : {}),
      });
      await setPortal(source, {state: upload.partial ? 'partial' : 'synced', syncedAt: Date.now(), count: data.received, message: upload.note});
    }
  } catch { await setPortal(source, {state: 'failed', message: 'CATlas is not reachable. Your last saved data is unchanged.'}); }
}

let reading: Promise<void> = Promise.resolve();
/** LMS and VITOL need no tab. One at a time, because they share one background page. */
function readPortals(forced: boolean) {
  reading = reading.then(async () => {
    for (const source of ['lms', 'vitol'] as const) await readPortal(source, forced);
  }).catch(() => {}).then(() => chrome.offscreen.closeDocument().catch(() => {}));
  return reading;
}
/** Runs on a timer while the browser is running. VTOP is read only through a tab that is already open. */
async function refresh() {
  if (!(await saved()).token || !navigator.onLine) return;
  for (const tab of await chrome.tabs.query({url: ['https://vtopcc.vit.ac.in/vtop/*']})) {
    const sent = tab.id !== undefined && await chrome.tabs.sendMessage(tab.id, {type: 'run'}).then(() => true, () => false);
    if (sent) break;
  }
  await readPortals(false);
}
/** Opens the page that VTOP itself shows after sign-in. It never signs in, so a session that VTOP has ended stays ended. */
async function keepVtopAwake() {
  const {vtopUsed, typed} = await working();
  if (typed && Date.now() - typed.at > TYPED_MS) await chrome.storage.session.remove('typed');
  if (!vtopUsed || !navigator.onLine || !(await saved()).token) return;
  if (Date.now() - vtopUsed > AWAKE_MS) return chrome.storage.session.remove('vtopUsed');
  const response = await fetch(portalUrls.vtop, {credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(20_000)}).catch(() => undefined);
  // A busy or failing VTOP says nothing about the session. Try again next time.
  if (!response?.ok) return;
  if (!vtopAccount(await response.text())) await chrome.storage.session.remove('vtopUsed');
}
async function offscreen(request: Omit<OffscreenRequest, 'type'>): Promise<ReadResult> {
  if (!await chrome.offscreen.hasDocument()) {
    await chrome.offscreen.createDocument({url: 'offscreen.html', reasons: [chrome.offscreen.Reason.DOM_PARSER], justification: 'Read assignment and quiz pages without opening a tab.'});
  }
  return await chrome.runtime.sendMessage({type: 'offscreen-read', ...request} satisfies OffscreenRequest) as ReadResult ?? {state: 'failed'};
}
async function readPortal(source: 'lms' | 'vitol', forced: boolean) {
  const {token, portals = {}, timetable, vitolHost = 'vitolcc.vit.ac.in', rejected = []} = await saved();
  if (!token) return;
  const last = portals[source];
  if (!forced && last?.state === 'synced' && last.syncedAt && Date.now() - last.syncedAt < FRESH_MS) return;
  if (forced) await setPortal(source, {state: 'reading'});
  let host = source === 'lms' ? 'lms.vit.ac.in' : vitolHost;
  let result = await offscreen({source, host, timetable});
  const login = result.state === 'signed_out' && !rejected.includes(source) ? await vault.read(source).catch(() => undefined) : undefined;
  if (login) {
    if (login.host && sourceOf(login.host) === source) host = login.host;
    result = await offscreen({source, host, timetable, login: {username: login.username, password: login.password}});
    if (result.state === 'signed_out' && result.login === 'rejected') await setRejected(source, true);
  }
  if (result.state === 'read') { if (await sameStudent(source, host, result.account)) await save(source, host, result.upload, token); return; }
  // The student asked for this sync: show the portal's own page, which says what it needs.
  if (forced) return openPortal(source, `https://${host}/my/`, [`https://${host}/*`]);
  // A portal that was never used stays quiet. One that was working says that it needs a sign-in.
  if (last?.syncedAt) await setPortal(source, {state: result.state === 'signed_out' ? 'signed_out' : 'failed', message: 'message' in result ? result.message : await signInHint(source)});
}
async function signInHint(source: Source) {
  if ((await saved()).rejected?.includes(source)) return `${source.toUpperCase()} did not accept the saved password. Sign in on its page with the right one, and CATlas will remember it.`;
  if ((await vault.status()).state === 'locked') return 'Enter your PIN here to fill in your sign-in.';
  return undefined;
}
chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === 'refresh') void refresh(); if (alarm.name === 'after-vtop') void afterVtop(); if (alarm.name === 'awake') void keepVtopAwake().catch(() => {}); });
const schedule = () => {
  for (const [name, periodInMinutes] of [['refresh', REFRESH_MINUTES], ['awake', AWAKE_MINUTES]] as const) {
    void chrome.alarms.get(name).then(alarm => { if (!alarm) void chrome.alarms.create(name, {delayInMinutes: 1, periodInMinutes}); });
  }
};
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
    return {run: forced || !fresh, forced, timetable, calendarDue: Date.now() - calendarAt > 24 * 60 * 60_000,
      accounts: message.source === 'vtop' && await accountsWanted()} satisfies PortalContext;
  }
  if (message.type === 'progress') {
    await setPortal(message.source, {state: message.state, message: message.message?.slice(0, 300) ?? (message.state === 'signed_out' ? await signInHint(message.source) : undefined)});
    if (message.state !== 'reading') {
      await finishTab({...sender.tab, url: sender.url}, message.state === 'signed_out', message.source, message.forced === true);
      if (message.source === 'vtop') void afterVtop();
    }
    return {};
  }
  if (message.type === 'login') {
    if (message.first) {
      const assist = (await working()).signInTab === sender.tab.id;
      if (assist) await chrome.storage.session.remove('signInTab');
      return {assist} satisfies LoginReply;
    }
    if (!token || !isSignInPage(sender.url!)) return {} satisfies LoginReply;
    // A request while the sign-in form is open could replace the CAPTCHA that the student is reading.
    if (message.source === 'vtop') await chrome.storage.session.remove('vtopUsed');
    const login = await vault.read(message.source).catch(() => undefined), typed = await takeTyped(message.source, sender.tab.id);
    if (message.refused && typed && login && typed.username === login.username && typed.password === login.password) await setRejected(message.source, true);
    if (message.source !== 'vtop' && login && (await saved()).rejected?.includes(message.source)) return {outdated: true} satisfies LoginReply;
    return {login: login && {username: login.username, password: login.password}} satisfies LoginReply;
  }
  if (message.type === 'typed') {
    if (token && sender.tab.id !== undefined && isSignInPage(sender.url!) && message.username.length <= 80 && message.password.length <= 200) {
      const typed = {source: message.source, tab: sender.tab.id, at: Date.now(), username: message.username.trim(), password: message.password};
      await exclusive(() => chrome.storage.session.set({typed}));
    }
    return {};
  }
  if (message.type === 'signed_in') {
    if (!token) return {};
    if (message.source === 'vtop') {
      // A tab that CATlas opened by itself is not a visit by the student.
      if (!(await working()).opened?.[sender.tab.id!]) await chrome.storage.session.set({vtopUsed: Date.now()});
      return {};
    }
    const typed = await takeTyped(message.source, sender.tab.id);
    if (typed && await sameStudent(message.source, host, message.account)) await keepTyped(message.source, host, typed);
    return {};
  }
  if (message.type === 'accounts') { if (token && host === 'vtopcc.vit.ac.in' && await sameStudent('vtop', host, message.account)) await keepAccounts(message.accounts); return {}; }
  if (!token) return {};
  if (message.upload.source !== message.source || message.upload.host !== host) return {};
  if (await sameStudent(message.source, host, message.account)) await save(message.source, host, message.upload, token, message.timetable);
  await finishTab(sender.tab, false, message.source);
  if (message.source === 'vtop') void afterVtop();
  return {};
}
function setRejected(source: Source, refused: boolean) {
  return exclusive(async () => {
    const others = ((await saved()).rejected ?? []).filter(item => item !== source);
    await chrome.storage.local.set({rejected: refused ? [...others, source] : others});
  });
}
async function takeTyped(source: Source, tab?: number) {
  return exclusive(async () => {
    const {typed} = await working();
    if (!typed || typed.source !== source || typed.tab !== tab) return undefined;
    await chrome.storage.session.remove('typed');
    return Date.now() - typed.at < TYPED_MS ? typed : undefined;
  });
}
/** The portal accepted it, so it is the right one. It replaces the one from VTOP, which never comes back over it. */
async function keepTyped(source: 'lms' | 'vitol', host: string, {username, password}: {username: string; password: string}) {
  if ((await saved()).autofillOff) return;
  try {
    const known = await vault.read(source);
    const same = known?.username === username && known.password === password;
    // VITOL can move to another address with the same login, which is then still the one from VTOP.
    if (!same || known.host !== host) await vault.save(source, {username, password, host, published: same && known.published});
    await setRejected(source, false);
  } catch { /* Locked by the PIN: nothing is saved, and the student is asked again next time. */ }
}
/** VTOP shows each student their own LMS and VITOL accounts. They are wanted until the student deletes the saved sign-ins. */
async function accountsWanted() {
  const {state, saved: logins} = await vault.status(), {rejected = [], autofillOff} = await saved();
  return !autofillOff && state !== 'locked' && (['lms', 'vitol'] as const).some(source => !logins[source] || rejected.includes(source));
}
async function keepAccounts(accounts: Extract<PortalMessage, {type: 'accounts'}>['accounts']) {
  // The student may have locked or deleted the saved sign-ins while VTOP was being read.
  if ((await saved()).autofillOff || (await vault.status()).state === 'locked') return;
  for (const source of ['lms', 'vitol'] as const) {
    const account = accounts[source], known = await vault.read(source).catch(() => undefined);
    if (!account || sourceOf(account.host) !== source || (known && (!known.published || (known.username === account.username && known.password === account.password)))) continue;
    await vault.save(source, {username: account.username, password: account.password, host: account.host, published: true});
    await setRejected(source, false);
    // A portal that could not be opened a moment ago can be opened now.
    await chrome.storage.session.set({afterVtop: true});
  }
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
