import {useCallback, useEffect, useState} from 'react';
import {CredentialVault, indexedDbStorage, pageMemory, type PortalLogin, type VaultStatus} from '../vault/credentialVault.js';

let shared: CredentialVault | undefined;
const CHANGED = 'catlas-sign-ins';
/** The one encrypted store of sign-ins on this device. Its contents are never sent to CATlas for keeping. */
export const signIns = () => shared ??= new CredentialVault(indexedDbStorage(), pageMemory());

type OtherPortal = 'lms' | 'vitol';
/** Signs in to LMS or VITOL through the CATlas server, which keeps the portal session and not the password. */
export async function connectPortal(portal: OtherPortal, login: PortalLogin, workspace: boolean, sync = true): Promise<{ok: boolean; refused?: boolean; message?: string}> {
  const response = await fetch(`/api/sources/${portal}/connect`, {method: 'POST', headers: {'Content-Type': 'application/json', Accept: 'application/json'}, signal: AbortSignal.timeout(45_000),
    body: JSON.stringify({...(workspace ? {username: login.username} : {}), password: login.password, ...(portal === 'vitol' ? {site: login.host?.split('.')[0] ?? 'vitolcc'} : {}), ...(sync ? {} : {sync: false})})}).catch(() => null);
  const data = await response?.json().catch(() => null) as {success?: boolean; error?: string; message?: string} | null | undefined;
  return {ok: !!response?.ok && data?.success === true, refused: data?.error === 'AUTH_EXPIRED', message: data?.message};
}

// A sign-in that a portal refused is not sent again until it changes or the page is reopened.
const refused = new Set<string>();
/**
 * Signs in again to portals that signed the student out, when this device has a sign-in saved for exactly that portal.
 * Resolves to true when saved sign-ins wait for the PIN.
 * Only in the workspace that saved it: another student on the same browser must not get this student's LMS or VITOL.
 */
export async function reconnectSaved(portals: OtherPortal[], user: {studentId: string; workspace?: boolean}): Promise<boolean> {
  if ((await signIns().status().catch(() => undefined))?.state === 'locked') return true;
  for (const portal of portals) {
    const login = await signIns().read(portal).catch(() => undefined);
    const attempt = login && `${portal} ${login.username} ${login.password}`;
    if (!login || login.owner !== user.studentId || !attempt || refused.has(attempt)) continue;
    if ((await connectPortal(portal, login, !!user.workspace, false)).refused) refused.add(attempt);
  }
  return false;
}

/** `undefined` while reading, `null` when this browser cannot keep sign-ins. */
export function useSignIns() {
  const [status, setStatus] = useState<VaultStatus | null>();
  useEffect(() => {
    let current = true;
    const read = () => { void signIns().status().then(next => { if (current) setStatus(next); }, () => { if (current) setStatus(null); }); };
    read();
    window.addEventListener(CHANGED, read);
    return () => { current = false; window.removeEventListener(CHANGED, read); };
  }, []);
  const change = useCallback(async <T,>(work: (vault: CredentialVault) => Promise<T>) => {
    try { return await work(signIns()); } finally { window.dispatchEvent(new Event(CHANGED)); }
  }, []);
  return {status, change};
}
