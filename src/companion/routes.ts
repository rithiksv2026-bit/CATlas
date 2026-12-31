import {createHash, randomBytes} from 'node:crypto';
import express, {type Express, type Request, type RequestHandler, type Response} from 'express';
import type {AppSession, AppUser} from '../server.js';
import type {CanonicalEvent} from '../domain/types.js';
import type {AcademicEventRepository} from '../persistence/repository.js';
import type {CompanionStore} from './store.js';
import {newDeviceToken, newPairingCode, PAIRING_TTL_MS, readPairingCode} from './store.js';
import {readUpload, toCanonicalEvents, UploadError} from './payload.js';
import type {VerifiedTimetable} from '../connectors/types.js';
import type {CompanionSourceState, CompanionUpload} from './types.js';

/** Lets the site see that this browser's extension belongs to another workspace, without naming its student. */
export const workspaceTag = (owner: string) => createHash('sha256').update('workspace:' + owner).digest('hex').slice(0, 24);
export interface CompanionDeps {
  store(): CompanionStore;
  handleAsync(handler: (req: Request, res: Response) => Promise<unknown>): RequestHandler;
  requireSession(req: Request, res: Response): Promise<AppSession | null>;
  loadSession(req: Request): Promise<AppSession | undefined>;
  /** Create an application session for a user and set its cookie. */
  startSession(req: Request, res: Response, user: AppUser): Promise<boolean>;
  readState(owner: string): Promise<{vtop?: CompanionSourceState; timetable?: VerifiedTimetable}>;
  mutate<T>(owner: string, edit: (data: AcademicEventRepository) => T): Promise<T>;
  importEvents(data: AcademicEventRepository, owner: string, source: CompanionUpload['source'], events: CanonicalEvent[], partial: boolean): {added: number; updated: number};
  afterImport(owner: string): Promise<void>;
}

const MINUTE = 60_000;
/** These two paths authenticate with a one-time code or a device token, never with a cookie. */
export const COOKIELESS_PATHS = new Set(['/v1/companion/claim', '/v1/companion/ingest', '/v1/companion/unlink', '/v1/companion/context']);

/** The phone bookmark runs on these pages. They may send a device token to two paths, and never a cookie. */
const PORTAL_ORIGIN = /^https:\/\/(?:vtopcc|lms|vitolcc[12]?)\.vit\.ac\.in$/;
const portalAccess: RequestHandler = (req, res, next) => {
  const origin = req.get('origin') ?? '';
  res.vary('Origin');
  if (PORTAL_ORIGIN.test(origin)) res.set({'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Max-Age': '600'});
  if (req.method === 'OPTIONS') { res.status(204).end(); return; }
  next();
};

function bearer(req: Request) {
  const match = /^Bearer (cat_[A-Za-z0-9_-]{43})$/.exec(req.get('authorization') ?? '');
  return match?.[1];
}
const tooMany = (res: Response, seconds = 600) => res.set('Retry-After', String(seconds)).status(429)
  .json({success: false, error: 'RATE_LIMITED', message: 'Too many attempts. Wait a few minutes and try again.'});

export function newWorkspaceUser(): AppUser {
  // 128 random bits: a workspace is never derived from, or guessable from, a registration number.
  const id = 'ws_' + randomBytes(16).toString('hex');
  return {id, studentId: id, name: 'VIT Student', vtopConnected: false, workspace: true};
}

export function registerCompanionRoutes(app: Express, deps: CompanionDeps) {
  const {handleAsync, requireSession} = deps;
  const address = (req: Request) => req.ip ?? 'unknown';

  app.use(['/api/v1/companion/ingest', '/api/v1/companion/context'], portalAccess);

  app.post('/api/v1/companion/context', handleAsync(async (req, res) => {
    const token = bearer(req);
    const device = token ? await deps.store().useDevice(token) : undefined;
    if (!device) return res.status(401).json({success: false, error: 'DEVICE_UNLINKED'});
    if (!await deps.store().allow('context', device.id, 60, 10 * MINUTE)) return tooMany(res);
    const {vtop, timetable} = await deps.readState(device.owner);
    return res.json({success: true, calendarDue: !vtop?.calendarAt || Date.now() - Date.parse(vtop.calendarAt) > 24 * 60 * MINUTE,
      timetable});
  }));

  // The key inside a phone bookmark. It can add data to this workspace and read back its timetable, nothing else.
  app.post('/api/v1/companion/bookmark', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    if (!await deps.store().allow('pairing', session.user.studentId, 20, 10 * MINUTE)) return tooMany(res);
    const token = newDeviceToken();
    if (!await deps.store().addDevice(token, session.user.studentId, 'Phone bookmark')) {
      return res.status(409).json({success: false, error: 'DEVICE_LIMIT', message: 'Ten browsers are already linked. Remove one first.'});
    }
    return res.status(201).json({success: true, token});
  }));

  // Start without VTOP. The workspace belongs to whoever holds its cookie, code or device token.
  app.post('/api/v1/workspaces', handleAsync(async (req, res) => {
    if (await deps.loadSession(req)) return res.json({success: true, created: false});
    if (!await deps.store().allow('workspace', address(req), 120, 60 * MINUTE)) return tooMany(res, 3600);
    if (!await deps.startSession(req, res, newWorkspaceUser())) return res.status(409).json({success: false, error: 'SESSION_CHANGED', message: 'Refresh the page and try again.'});
    return res.status(201).json({success: true, created: true});
  }));

  app.post('/api/v1/companion/pairing', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const kind = req.body?.kind;
    if (kind !== 'extension' && kind !== 'phone') return res.status(400).json({success: false, error: 'INVALID_KIND'});
    if (!await deps.store().allow('pairing', session.user.studentId, 20, 10 * MINUTE)) return tooMany(res);
    const code = newPairingCode();
    await deps.store().putPairing(code, {owner: session.user.studentId, user: {...session.user, vtopConnected: false}, kind});
    return res.status(201).json({success: true, code, expiresAt: Date.now() + PAIRING_TTL_MS});
  }));

  app.post('/api/v1/companion/claim', handleAsync(async (req, res) => {
    if (!await deps.store().allow('claim', address(req), 120, 10 * MINUTE)) return tooMany(res);
    const code = readPairingCode(req.body?.code);
    const pairing = code ? await deps.store().takePairing(code, 'extension') : undefined;
    if (!pairing) return res.status(410).json({success: false, error: 'CODE_EXPIRED', message: 'That code has expired or was already used. Get a new one in CATlas.'});
    const label = /^[\w .()/-]{1,60}$/.test(String(req.body?.label ?? '')) ? String(req.body.label) : 'Browser';
    const token = newDeviceToken();
    if (!await deps.store().addDevice(token, pairing.owner, label)) {
      return res.status(409).json({success: false, error: 'DEVICE_LIMIT', message: 'Ten browsers are already linked. Remove one in CATlas first.'});
    }
    return res.status(201).json({success: true, token, workspace: workspaceTag(pairing.owner)});
  }));

  app.post('/api/v1/companion/unlink', handleAsync(async (req, res) => {
    const token = bearer(req);
    if (token) await deps.store().removeDeviceByToken(token);
    return res.json({success: true});
  }));

  app.post('/api/v1/companion/ingest', handleAsync(async (req, res) => {
    const token = bearer(req);
    const device = token ? await deps.store().useDevice(token) : undefined;
    if (!device) return res.status(401).json({success: false, error: 'DEVICE_UNLINKED', message: 'Link this browser to CATlas again.'});
    if (!await deps.store().allow('ingest', device.id, 60, 10 * MINUTE)) return tooMany(res);
    let upload: CompanionUpload;
    try { upload = readUpload(req.body); }
    catch (error) {
      if (!(error instanceof UploadError)) throw error;
      return res.status(422).json({success: false, error: 'INVALID_UPLOAD', message: error.message});
    }
    const now = new Date().toISOString();
    const events = toCanonicalEvents(upload, device.owner, now);
    const counts = await deps.mutate(device.owner, data => {
      const previous = data.companionState(device.owner)[upload.source];
      const state: CompanionSourceState = {
        syncedAt: now, host: upload.host, partial: upload.partial, note: upload.note, itemsDetected: events.length,
        semesterId: upload.semesterId, semesters: upload.semesters, registrations: upload.registrations,
        // The calendar is optional in an upload. Keep the last one that was read for the same semester.
        calendarAt: upload.calendar ? now : previous?.semesterId === upload.semesterId ? previous?.calendarAt : undefined,
        calendar: upload.calendar ?? (previous?.semesterId === upload.semesterId ? previous?.calendar : undefined),
      };
      data.setCompanionState(device.owner, upload.source, state);
      if (upload.source === 'vtop' && upload.semesterId && upload.registrations?.length) {
        data.setTimetable(device.owner, {semesterId: upload.semesterId, registrations: upload.registrations,
          semesterLabel: upload.semesters?.find(item => item.id === upload.semesterId)?.label});
      }
      return deps.importEvents(data, device.owner, upload.source, events, upload.partial);
    });
    await deps.afterImport(device.owner);
    return res.json({success: true, received: events.length, ...counts, syncedAt: now});
  }));

  app.get('/api/v1/companion/devices', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    return res.json({success: true, devices: await deps.store().devices(session.user.studentId)});
  }));

  app.delete('/api/v1/companion/devices/:id', handleAsync(async (req, res) => {
    const session = await requireSession(req, res);
    if (!session) return;
    const removed = await deps.store().removeDevice(session.user.studentId, String(req.params.id));
    return res.status(removed ? 200 : 404).json({success: removed});
  }));

  // Open the same workspace on a phone. The code is redeemed for a new cookie on that phone only.
  app.post('/api/v1/companion/link', handleAsync(async (req, res) => {
    if (!await deps.store().allow('claim', address(req), 120, 10 * MINUTE)) return tooMany(res);
    const code = readPairingCode(req.body?.code);
    const pairing = code ? await deps.store().takePairing(code, 'phone') : undefined;
    if (!pairing) return res.status(410).json({success: false, error: 'CODE_EXPIRED', message: 'That code has expired or was already used. Get a new one on your laptop.'});
    if (!await deps.startSession(req, res, pairing.user)) return res.status(409).json({success: false, error: 'SESSION_CHANGED', message: 'Refresh the page and try again.'});
    return res.json({success: true});
  }));
}

/** The upload is larger than ordinary API requests because it can carry a full academic calendar. */
export const ingestBody = express.json({limit: '1mb'});
