import {useCallback, useEffect, useState} from 'react';

/** The page's side of the CATlas Connect extension (extension/src/bridge.ts). */
export type ConnectSource = 'vtop' | 'lms' | 'vitol';
export interface ConnectPortal {state: 'synced' | 'partial' | 'signed_out' | 'failed' | 'reading'; at: number; syncedAt?: number; count?: number; message?: string}
export interface ConnectStatus {linked: boolean; portals: Partial<Record<ConnectSource, ConnectPortal>>}

/** The Android app (android/) answers the same messages as the extension, through this object instead of a page script. */
interface NativeApp {version(): number; post(json: string): void}
const native = () => (window as Window & {CATlasNative?: NativeApp}).CATlasNative;
export const inAndroidApp = () => Boolean(native());
/** Raise with VERSION in android/src/app/catlas/student/MainActivity.java. */
const latestApp = 1;
export const androidAppOutdated = () => { const app = native(); return !!app && app.version() < latestApp; };

export const connectInstalled = () => inAndroidApp() || Boolean(document.documentElement.dataset.catlasConnect);
const post = (message: object) => {
  const app = native();
  if (app) app.post(JSON.stringify(message));
  else window.postMessage({to: 'catlas-connect', ...message}, window.location.origin);
};
export const requestConnectSync = (sources?: ConnectSource[]) => post({type: 'sync', ...(sources ? {sources} : {})});
export const unlinkApp = () => { if (inAndroidApp()) post({type: 'unlink'}); };
export const requestReminders = (on?: boolean) => post({type: 'reminders', ...(on === undefined ? {} : {on})});
export const testReminder = () => post({type: 'test-reminder'});

export interface AppReminders {on: boolean; allowed: boolean; planned: number}
export type SyncOutcome = Partial<Record<ConnectSource, 'synced' | 'partial' | 'signed_out' | 'failed'>> & {message?: string};
interface ConnectMessage {type: string; status?: ConnectStatus; result?: {success: boolean; message?: string}; outcome?: SyncOutcome; reminders?: AppReminders}
export function listenToConnect(listener: (message: ConnectMessage) => void) {
  const receive = (event: MessageEvent) => {
    if (event.source === window && event.origin === window.location.origin && event.data?.from === 'catlas-connect') listener(event.data);
  };
  window.addEventListener('message', receive);
  return () => window.removeEventListener('message', receive);
}

export async function createPairingCode(kind: 'extension' | 'phone') {
  const response = await fetch('/api/v1/companion/pairing', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({kind})});
  const data = await response.json().catch(() => null) as {code?: string; expiresAt?: number; message?: string} | null;
  if (!response.ok || !data?.code) throw new Error(data?.message ?? 'Could not create a code. Try again.');
  return {code: data.code, expiresAt: data.expiresAt ?? Date.now()};
}
export const formatCode = (code: string) => `${code.slice(0, 5)}-${code.slice(5)}`;

export function useConnect() {
  const [installed, setInstalled] = useState(connectInstalled);
  const [status, setStatus] = useState<ConnectStatus | null>(null);
  const [linking, setLinking] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const stop = listenToConnect(message => {
      setInstalled(true);
      if (message.type === 'status' && message.status) setStatus(message.status);
      if (message.type === 'paired') {
        setLinking(false);
        setError(message.result?.success ? '' : message.result?.message ?? 'Could not link this browser.');
      }
    });
    if (connectInstalled()) post({type: 'status'});
    return stop;
  }, []);
  const link = useCallback(async () => {
    setLinking(true); setError('');
    try { post({type: 'pair', code: (await createPairingCode('extension')).code}); }
    catch (reason) { setLinking(false); setError(reason instanceof Error ? reason.message : 'Could not link this browser.'); }
  }, []);
  return {installed, status, linking, error, link};
}

/** Wait for one answer from the app. */
function answer(type: string, ask: () => void) {
  return new Promise<ConnectMessage>((resolve, reject) => {
    const timer = window.setTimeout(() => { stop(); reject(new Error('CATlas did not answer. Close the app and open it again.')); }, 40_000);
    const stop = listenToConnect(message => { if (message.type === type) { window.clearTimeout(timer); stop(); resolve(message); } });
    ask();
  });
}
/** Link the app to the schedule that is open in it now. */
export async function linkApp() {
  const {code} = await createPairingCode('extension');
  const {result} = await answer('paired', () => post({type: 'pair', code}));
  if (!result?.success) throw new Error(result?.message ?? 'Could not link this phone. Try again.');
}
/** One tap in the app: link it if needed, then read the portals. The app opens a sign-in page only when a portal needs one. */
export async function syncApp(sources?: ConnectSource[]) {
  const {status} = await answer('status', () => post({type: 'status'}));
  if (!status?.linked) await linkApp();
  requestConnectSync(sources);
}
const names = {vtop: 'VTOP', lms: 'LMS', vitol: 'VITOL'} as const;
export function describeSync(outcome: SyncOutcome): {text: string; type: 'success' | 'info' | 'warning'} {
  const all = Object.keys(names) as ConnectSource[];
  const done = all.filter(id => outcome[id] === 'synced' || outcome[id] === 'partial').map(id => names[id]);
  const signedOut = all.filter(id => outcome[id] === 'signed_out').map(id => names[id]);
  if (outcome.message) return {text: (done.length ? `Synced ${done.join(' and ')}. ` : '') + outcome.message, type: 'warning'};
  if (!done.length) return {text: 'Nothing was synced. Tap Sync and sign in to update your schedule.', type: 'info'};
  return {text: `Synced ${done.length === 3 ? 'VTOP, LMS and VITOL' : done.join(' and ')}.` + (signedOut.length ? ` ${signedOut.join(' and ')} not signed in.` : ''), type: 'success'};
}
export function useReading() {
  const {status} = useConnect();
  return Object.values(status?.portals ?? {}).some(portal => portal?.state === 'reading' && Date.now() - portal.at < 240_000);
}
