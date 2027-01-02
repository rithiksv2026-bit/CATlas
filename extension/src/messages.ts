import type {PortalAccount} from '../../src/connectors/vtop/vtopPortalCredentials.js';
import type {PortalLogin, VaultStatus} from '../../src/vault/credentialVault.js';
import type {CompanionUpload} from '../../src/companion/types.js';
import type {VerifiedTimetable} from '../../src/connectors/types.js';

export type Source = 'vtop' | 'lms' | 'vitol';
export type PortalState = 'synced' | 'partial' | 'signed_out' | 'failed' | 'reading';
export interface PortalStatus {state: PortalState; at: number; syncedAt?: number; count?: number; message?: string}
/** `vault` tells CATlas only whether sign-ins are saved, never for whom. */
export interface ConnectStatus {linked: boolean; /** Which CATlas workspace this browser is linked to. */ workspace?: string; vault: VaultStatus['state']; portals: Partial<Record<Source, PortalStatus>>}

/** Sent by a portal page to the background worker. */
export type PortalMessage =
  | {type: 'context'; source: Source}
  | {type: 'progress'; source: Source; state: 'signed_out' | 'failed' | 'reading'; message?: string; forced?: boolean}
  /** The sign-in form is on screen: ask for the login to put into it. */
  | {type: 'login'; source: Source; /** This is VTOP's first page, not the form itself. */ first?: boolean; /** The page says that the last password was wrong. */ refused?: boolean}
  /** The student pressed the sign-in button. Kept in memory until the portal accepts or refuses it. */
  | {type: 'typed'; source: 'lms' | 'vitol'; username: string; password: string}
  /** This page belongs to a signed-in student. */
  | {type: 'signed_in'; source: Source; account: string}
  | {type: 'accounts'; source: 'vtop'; account: string; accounts: PortalAccounts}
  | {type: 'upload'; source: Source; account: string; upload: CompanionUpload; timetable?: VerifiedTimetable};
/** Sent by the popup or by the CATlas page. */
export type ControlMessage = {type: 'status'} | {type: 'sync'} | {type: 'pair'; code: string} | {type: 'unlink'};
/** Sent by the worker to its own background page. */
export interface OffscreenRequest {type: 'offscreen-read'; source: 'lms' | 'vitol'; host: string; timetable?: VerifiedTimetable; login?: Pick<PortalLogin, 'username' | 'password'>}
export type PortalAccounts = Partial<Record<'lms' | 'vitol', PortalAccount>>;
export interface LoginReply {login?: Pick<PortalLogin, 'username' | 'password'>; /** The portal no longer accepts the saved password. */ outdated?: boolean; /** CATlas opened this tab, so it may go on from VTOP's first page to the student form. */ assist?: boolean}
export interface PortalContext {run: boolean; forced?: boolean; calendarDue?: boolean; /** VTOP's page with the LMS and VITOL accounts is wanted. */ accounts?: boolean; timetable?: VerifiedTimetable}

export const send = <T>(message: PortalMessage | ControlMessage) => chrome.runtime.sendMessage(message) as Promise<T>;
export const portalUrls = {
  vtop: 'https://vtopcc.vit.ac.in/vtop/content',
  vtopSignIn: 'https://vtopcc.vit.ac.in/vtop/open/page',
  lms: 'https://lms.vit.ac.in/my/',
} as const;
/** The portals' own sign-in pages. A form anywhere else, such as a file that a teacher uploaded to LMS, never gets the saved login. */
export function isSignInPage(address: string) {
  const {hostname, pathname, protocol} = new URL(address), source = sourceOf(hostname);
  return protocol === 'https:' && !!source && (source === 'vtop' ? /^\/vtop\/login(?:\/|$)/ : /^\/login\/(?:index\.php)?$/).test(pathname);
}
export function sourceOf(host: string): Source | undefined {
  return host === 'vtopcc.vit.ac.in' ? 'vtop' : host === 'lms.vit.ac.in' ? 'lms' : /^vitolcc[12]?\.vit\.ac\.in$/.test(host) ? 'vitol' : undefined;
}
