import type {CompanionUpload} from '../../src/companion/types.js';
import type {VerifiedTimetable} from '../../src/connectors/types.js';

export type Source = 'vtop' | 'lms' | 'vitol';
export type PortalState = 'synced' | 'partial' | 'signed_out' | 'failed' | 'reading';
export interface PortalStatus {state: PortalState; at: number; syncedAt?: number; count?: number; message?: string}
export interface ConnectStatus {linked: boolean; portals: Partial<Record<Source, PortalStatus>>}

/** Sent by a portal page to the background worker. */
export type PortalMessage =
  | {type: 'context'; source: Source}
  | {type: 'progress'; source: Source; state: 'signed_out' | 'failed' | 'reading'; message?: string}
  | {type: 'upload'; source: Source; upload: CompanionUpload; timetable?: VerifiedTimetable};
/** Sent by the popup or by the CATlas page. */
export type ControlMessage = {type: 'status'} | {type: 'sync'} | {type: 'pair'; code: string} | {type: 'unlink'};
/** Sent by the worker to its own background page. */
export interface OffscreenRequest {type: 'offscreen-read'; source: 'lms' | 'vitol'; host: string; timetable?: VerifiedTimetable}
export interface PortalContext {run: boolean; forced?: boolean; calendarDue?: boolean; timetable?: VerifiedTimetable}

export const send = <T>(message: PortalMessage | ControlMessage) => chrome.runtime.sendMessage(message) as Promise<T>;
export const portalUrls = {
  vtop: 'https://vtopcc.vit.ac.in/vtop/content',
  vtopSignIn: 'https://vtopcc.vit.ac.in/vtop/open/page',
  lms: 'https://lms.vit.ac.in/my/',
} as const;
export function sourceOf(host: string): Source | undefined {
  return host === 'vtopcc.vit.ac.in' ? 'vtop' : host === 'lms.vit.ac.in' ? 'lms' : /^vitolcc[12]?\.vit\.ac\.in$/.test(host) ? 'vitol' : undefined;
}
