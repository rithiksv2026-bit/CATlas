import {useCallback, useEffect, useState} from 'react';

/** The page's side of the CATlas Connect extension (extension/src/bridge.ts). */
export type ConnectSource = 'vtop' | 'lms' | 'vitol';
export interface ConnectPortal {state: 'synced' | 'partial' | 'signed_out' | 'failed' | 'reading'; at: number; syncedAt?: number; count?: number; message?: string}
export interface ConnectStatus {linked: boolean; /** The workspace that this browser's extension is linked to. */ workspace?: string; vault?: 'empty' | 'open' | 'locked'; portals: Partial<Record<ConnectSource, ConnectPortal>>}

export const connectInstalled = () => Boolean(document.documentElement.dataset.catlasConnect);
const post = (message: object) => window.postMessage({to: 'catlas-connect', ...message}, window.location.origin);
export const requestConnectSync = () => post({type: 'sync'});

let workspace: string | undefined;
/** Tells this page whose workspace is open, so an extension that belongs to someone else counts as not linked. */
export function setConnectWorkspace(tag?: string) {
  if (tag === workspace) return;
  workspace = tag;
  if (connectInstalled()) post({type: 'status'});
}

export function listenToConnect(listener: (message: {type: string; status?: ConnectStatus; result?: {success: boolean; message?: string}}) => void) {
  const receive = (event: MessageEvent) => {
    if (event.source === window && event.origin === window.location.origin && event.data?.from === 'catlas-connect') {
      const {status} = event.data as {status?: ConnectStatus};
      const theirs = status?.workspace && workspace && status.workspace !== workspace;
      listener(theirs ? {...event.data, status: {linked: false, portals: {}}} : event.data);
    }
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
