import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Server} from 'node:http';
import type {Pool} from 'pg';
import {PGlite} from '@electric-sql/pglite';
import {randomBytes} from 'node:crypto';
import {app, appSessions, localCompanion, repository} from '../src/server.js';
import * as persistence from '../src/persistence/sharedStorage.js';
import {SharedStorage} from '../src/persistence/sharedStorage.js';
import * as vtopAuth from '../src/connectors/vtop/vtopAuth.js';
import {LmsConnector} from '../src/connectors/lms/lmsConnector.js';
import {VtopConnector} from '../src/connectors/vtop/vtopConnector.js';
import {MemoryCompanionStore, newPairingCode, readPairingCode, type CompanionStore} from '../src/companion/store.js';
import {readUpload, toCanonicalEvents, UploadError} from '../src/companion/payload.js';

let server: Server, base: string;
beforeAll(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
});
afterAll(() => { server.close(); });
beforeEach(() => { vi.restoreAllMocks(); repository.clearAll(); appSessions.clear(); localCompanion.reset(); });

const call = (path: string, body?: unknown, headers: Record<string, string> = {}, method = 'POST') => fetch(base + path, {
  method, headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
const cookieOf = (response: Response) => /catalyst_session=[^;]+/.exec(response.headers.get('set-cookie') ?? '')![0];
const workspace = async () => cookieOf(await call('/api/v1/workspaces'));
async function device(cookie: string) {
  const {code} = await (await call('/api/v1/companion/pairing', {kind: 'extension'}, {Cookie: cookie})).json();
  return (await (await call('/api/v1/companion/claim', {code, label: 'Chrome on Windows'})).json()).token as string;
}
/** Without a VTOP timetable, uploaded LMS work waits in the review tray. */
const waiting = async (cookie: string) => (await (await call('/api/v1/workspace', undefined, {Cookie: cookie}, 'GET')).json()).review;

const lms = (over: object = {}, event: object = {}) => ({v: 1, source: 'lms', host: 'lms.vit.ac.in', partial: false, events: [{
  sourceEventId: 'lms:lms.vit.ac.in:activity:assign:501', kind: 'da', title: 'Digital Assignment 1', courseCode: 'TEST1001', classId: 'COURSE-7',
  status: 'scheduled', dueAt: '2030-01-05T18:29:00.000Z', submissionUrl: 'https://lms.vit.ac.in/mod/assign/view.php?id=501', ...event}], ...over});

describe('CATlas Connect pairing and intake', () => {
  it('links a browser with a one-time code and stores only what it uploads', async () => {
    const cookie = await workspace(), token = await device(cookie);
    const saved = await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token});
    expect(await saved.json()).toMatchObject({success: true, received: 1, added: 1});
    expect(await waiting(cookie)).toMatchObject([{key: 'lms.vit.ac.in/7', reason: 'no_timetable', items: [{title: 'Digital Assignment 1'}]}]);
    expect(repository.getAllEvents()).toMatchObject([{title: 'Digital Assignment 1', origin: 'lms', via: 'companion', provenance: 'official'}]);
    const status = await (await call('/api/v1/workspace', undefined, {Cookie: cookie}, 'GET')).json();
    expect(status.events).toEqual([]);
    expect(status.statusReports.lms).toMatchObject({status: 'live_synced', connectionMethod: 'companion', itemsDetected: 1});
  });
  it('asks about LMS work that the server read only when VTOP lists the course', async () => {
    const cookie = await workspace(), token = await device(cookie);
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token});
    const read = {...repository.getAllEvents()[0]!, via: undefined};
    const timetable = {semesterId: 'CH20262705', registrations: [{courseCode: 'TEST2002', classId: 'CH002', faculty: 'NILA SAMPLE'}]};
    repository.setTimetable(read.ownerUserId, timetable);
    vi.spyOn(VtopConnector.prototype, 'getVerifiedTimetable').mockReturnValue(timetable);
    const save = (title: string, teachers: string[]) => repository.saveEvent({...read, semesterVerification: 'unverified', personalCalendarVerified: false, reviewReason: 'teacher_missing',
      portalCourse: {key: 'lms.vit.ac.in/7', title, teachers}});
    save('TEST2002 Synthetic', []);
    expect(await waiting(cookie)).toMatchObject([{reason: 'teacher_missing', suggestedClassIds: ['CH002']}]);
    save('TEST2002 Synthetic', ['Someone Else']);
    expect(await waiting(cookie)).toEqual([]);
    save('TEST1001 Synthetic', []);
    expect(await waiting(cookie)).toEqual([]);
  });
  it('clears a sign-in warning when an upload has no items', async () => {
    const cookie = await workspace(), token = await device(cookie);
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token});
    const owner = repository.getAllEvents()[0]!.ownerUserId;
    repository.setPortalReconnect(owner, 'lms', true);
    expect((await call('/api/v1/companion/ingest', lms({events: []}), {Authorization: 'Bearer ' + token})).status).toBe(200);
    expect(repository.portalReconnectPending(owner, 'lms')).toBe(false);
  });
  it('keeps every workspace separate', async () => {
    const mine = await workspace(), other = await workspace();
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + await device(mine)});
    expect(await waiting(mine)).toHaveLength(1);
    expect(await waiting(other)).toHaveLength(0);
  });
  it('never lets an upload choose its owner, provenance, hash or verification time', () => {
    const [event] = toCanonicalEvents(readUpload(lms({ownerUserId: '21BCE0001'}, {ownerUserId: '21BCE0001', id: 'x', provenance: 'student_created', materialHash: 'x', lastVerifiedAt: '2099-01-01', origin: 'vtop'})), 'ws_mine', '2026-12-30T00:00:00.000Z');
    expect(event).toMatchObject({ownerUserId: 'ws_mine', provenance: 'official', origin: 'lms', lastVerifiedAt: '2026-12-30T00:00:00.000Z'});
    expect(event!.id).not.toBe('x');
    expect(event!.materialHash).toMatch(/^[a-f0-9]{64}$/);
  });
  it.each([
    ['a link to another site', lms({}, {submissionUrl: 'https://evil.example/mod/assign/view.php?id=1'})],
    ['a script link', lms({}, {submissionUrl: 'javascript:alert(1)'})],
    ['a lookalike host', lms({host: 'lms.vit.ac.in.evil.example'})],
    ['an identity from another portal', lms({}, {sourceEventId: 'vtop:TEST1001'})],
    ['an impossible date', lms({}, {startsOn: '2026-02-31'})],
    ['an oversized title', lms({}, {title: 'x'.repeat(301)})],
    ['a wrong kind', lms({}, {kind: 'fat'})],
    ['too many events', lms({events: Array.from({length: 401}, () => ({}))})],
    ['an unknown version', lms({v: 2})],
    ['nothing', null],
  ])('rejects %s', (_name, upload) => { expect(() => readUpload(upload)).toThrow(UploadError); });
  it('ignores a calendar key that could reach an object prototype', () => {
    const calendar = JSON.parse('{"groupId":"ALL","groups":[],"byGroup":{"__proto__":[]}}');
    const upload = readUpload({v: 1, source: 'vtop', host: 'vtopcc.vit.ac.in', partial: false, events: [], calendar});
    expect(Object.getPrototypeOf(upload.calendar!.byGroup)).toBe(Object.prototype);
  });
  it('refuses uploads with a cookie, a wrong token or no token, and codes of the wrong kind', async () => {
    const cookie = await workspace();
    for (const headers of [{Cookie: cookie}, {Authorization: 'Bearer cat_' + 'a'.repeat(43)}, {}] as Array<Record<string, string>>) {
      expect((await call('/api/v1/companion/ingest', lms(), headers)).status).toBe(401);
    }
    const {code} = await (await call('/api/v1/companion/pairing', {kind: 'phone'}, {Cookie: cookie})).json();
    expect((await call('/api/v1/companion/claim', {code})).status).toBe(410);
    expect((await call('/api/v1/companion/link', {code})).status).toBe(200);
    expect((await call('/api/v1/companion/link', {code})).status).toBe(410);
  });
  it('revokes a browser only for its own workspace', async () => {
    const mine = await workspace(), other = await workspace(), token = await device(mine);
    const {devices: [linked]} = await (await call('/api/v1/companion/devices', undefined, {Cookie: mine}, 'GET')).json();
    expect(JSON.stringify(linked)).not.toContain(token);
    expect((await call('/api/v1/companion/devices/' + linked.id, undefined, {Cookie: other}, 'DELETE')).status).toBe(404);
    expect((await call('/api/v1/companion/devices/' + linked.id, undefined, {Cookie: mine}, 'DELETE')).status).toBe(200);
    expect((await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token})).status).toBe(401);
  });
  it('blocks another site from creating a code or linking a session', async () => {
    const cookie = await workspace();
    for (const path of ['/api/v1/companion/pairing', '/api/v1/companion/link', '/api/v1/workspaces']) {
      expect((await call(path, {kind: 'phone'}, {Cookie: cookie, Origin: 'https://evil.example'})).status).toBe(403);
    }
  });
  it('limits password attempts per university account', async () => {
    const cookie = await workspace();
    const login = vi.spyOn(LmsConnector.prototype, 'authenticatePublished').mockRejectedValue(new Error('no'));
    const attempt = (username: string) => call('/api/sources/lms/connect', {username, password: 'fictional'}, {Cookie: cookie});
    for (let i = 0; i < 10; i++) await attempt('24TST0001');
    expect((await attempt('24tst0001')).status).toBe(429);
    expect(login).toHaveBeenCalledTimes(10);
    expect((await attempt('24TST0002')).status).not.toBe(429);
  });
  it('connects LMS in a workspace that has never used VTOP', async () => {
    const cookie = await workspace();
    const login = vi.spyOn(LmsConnector.prototype, 'authenticatePublished').mockResolvedValue(undefined);
    expect((await call('/api/sources/lms/connect', {password: 'fictional'}, {Cookie: cookie})).status).toBe(400);
    await call('/api/sources/lms/connect', {username: '24TST0001', password: 'fictional'}, {Cookie: cookie});
    expect(login).toHaveBeenCalledWith({username: '24TST0001', password: 'fictional', host: 'lms.vit.ac.in'});
  });
  it('keeps a workspace and its data when the student later signs in to VTOP there', async () => {
    const cookie = await workspace();
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + await device(cookie)});
    vi.spyOn(vtopAuth, 'authenticateVtop').mockResolvedValue({success: true, authorizedID: 'A', studentId: '24TST0001', cookies: 'JSESSIONID=x', csrf: 'c'});
    const response = await call('/api/v1/login', {sessionId: 'attempt', username: '24TST0001', password: 'p', captchaStr: 'C', deferSync: true}, {Cookie: cookie + '; catalyst_login=attempt'});
    expect((await response.clone().json()).user).toMatchObject({workspace: true, portalId: '24TST0001'});
    expect(await waiting(cookieOf(response))).toHaveLength(1);
  });
  it('keeps the newer timetable from the extension when a sync did not read VTOP', async () => {
    const cookie = await workspace(), token = await device(cookie);
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token});
    const owner = repository.getAllEvents()[0]!.ownerUserId!;
    const older = {semesterId: 'CH20262701', registrations: [{courseCode: 'TEST1001', classId: 'CH001', faculty: 'IRIS EXAMPLE'}]};
    const newer = {semesterId: 'CH20262705', registrations: [{courseCode: 'TEST2002', classId: 'CH002', faculty: 'NILA SAMPLE'}]};
    repository.setTimetable(owner, newer);
    vi.spyOn(VtopConnector.prototype, 'getVerifiedTimetable').mockReturnValue(older);
    vi.spyOn(LmsConnector.prototype, 'getSession').mockReturnValue({source: 'lms', cookies: 'synthetic', createdAt: new Date().toISOString()});
    const read = vi.spyOn(LmsConnector.prototype, 'sync').mockResolvedValue({success: true, normalizedEvents: [], isPartial: false} as never);
    expect((await call('/api/v1/sync', {source: 'lms'}, {Cookie: cookie})).status).toBe(200);
    expect(read.mock.calls[0]![0].timetable).toEqual(newer);
    expect(repository.learningState(owner).timetable).toEqual(newer);
  });
  it('shows confirmed LMS work on a device whose own session did not read it', async () => {
    const cookie = await workspace();
    await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + await device(cookie)});
    const read = {...repository.getAllEvents()[0]!, via: undefined};
    repository.setTimetable(read.ownerUserId!, {semesterId: 'CH20262705', registrations: [{courseCode: 'TEST1001', classId: 'CH001', faculty: 'IRIS EXAMPLE'}]});
    repository.saveEvent({...read, semesterVerification: 'verified', semesterId: 'CH20262705', classId: 'CH001', reviewReason: undefined,
      portalCourse: {key: 'lms.vit.ac.in/7', title: 'TEST1001 Synthetic', teachers: ['Iris Example']}});
    // This device has read LMS itself before, but its own list does not hold this item.
    const report = new LmsConnector().getStatusReport();
    vi.spyOn(LmsConnector.prototype, 'getStatusReport').mockReturnValue({...report, semesterId: 'CH20262705', lastSuccessfulSyncAt: new Date().toISOString()});
    const state = await (await call('/api/v1/workspace', undefined, {Cookie: cookie}, 'GET')).json();
    expect(state.events).toMatchObject([{title: 'Digital Assignment 1'}]);
  });
  it('tells the site which workspace a browser is linked to, without naming the student', async () => {
    const mine = await workspace(), other = await workspace();
    const {code} = await (await call('/api/v1/companion/pairing', {kind: 'extension'}, {Cookie: mine})).json();
    const claimed = await (await call('/api/v1/companion/claim', {code, label: 'Chrome'})).json();
    const state = async (cookie: string) => (await call('/api/v1/workspace', undefined, {Cookie: cookie}, 'GET')).json();
    const [me, them] = [await state(mine), await state(other)];
    expect(claimed.workspace).toMatch(/^[0-9a-f]{24}$/);
    expect(me.workspaceTag).toBe(claimed.workspace);
    expect(them.workspaceTag).not.toBe(claimed.workspace);
    expect(claimed.workspace).not.toContain(me.user.studentId);
  });
  it('explains what to do when a workspace has nothing to sync from here', async () => {
    const response = await call('/api/v1/sync', {source: 'all'}, {Cookie: await workspace()});
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({error: 'NO_DIRECT_CONNECTION', message: 'Sign in to VTOP to sync on this device.'});
  });
  it('lets only the portals use a bookmark key from another site, and gives the key no other power', async () => {
    const cookie = await workspace();
    expect((await call('/api/v1/companion/bookmark')).status).toBe(401);
    expect((await call('/api/v1/companion/bookmark', {}, {Cookie: cookie, Origin: 'https://vtopcc.vit.ac.in'})).status).toBe(403);
    const {token} = await (await call('/api/v1/companion/bookmark', {}, {Cookie: cookie})).json();
    const from = (origin: string, path = 'ingest') => call('/api/v1/companion/' + path, lms(), {Origin: origin, Authorization: 'Bearer ' + token});
    expect((await from('https://lms.vit.ac.in')).headers.get('access-control-allow-origin')).toBe('https://lms.vit.ac.in');
    for (const origin of ['https://evil.example', 'https://lms.vit.ac.in.evil.example', 'http://lms.vit.ac.in']) expect((await from(origin)).headers.get('access-control-allow-origin')).toBeNull();
    expect((await from('https://lms.vit.ac.in')).headers.get('access-control-allow-credentials')).toBeNull();
    expect(await (await from('https://lms.vit.ac.in', 'context')).json()).toEqual({success: true, calendarDue: true});
    expect((await call('/api/v1/workspace', undefined, {Authorization: 'Bearer ' + token}, 'GET')).status).toBe(401);
    expect((await from('https://lms.vit.ac.in', 'devices')).headers.get('access-control-allow-origin')).toBeNull();
  });
  it('reads codes the way people type them', () => {
    const code = newPairingCode();
    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{10}$/);
    expect(readPairingCode(` ${code.slice(0, 5).toLowerCase()}-${code.slice(5)} `)).toBe(code);
    expect(readPairingCode('OIL0011111')).toBe('0110011111');
    expect(readPairingCode('short')).toBeUndefined();
  });
});

describe.each(['memory', 'postgres'] as const)('companion store: %s', kind => {
  let store: CompanionStore, db: PGlite | undefined, shared: SharedStorage;
  beforeAll(async () => {
    if (kind === 'memory') { store = new MemoryCompanionStore(); return; }
    db = new PGlite();
    const query = async (sql: string, values?: unknown[]) => { const r = await db!.query(sql, values); return {...r, rowCount: r.affectedRows || r.rows.length}; };
    shared = new SharedStorage({query, connect: async () => ({query, release() {}})} as unknown as Pool, randomBytes(32));
    await shared.ready();
    store = shared.companion;
  });
  afterAll(async () => { await db?.close(); });
  const user = {id: 'ws_a', studentId: 'ws_a', name: 'VIT Student', vtopConnected: false, workspace: true};

  it('hands a code to exactly one of two simultaneous claims', async () => {
    await store.putPairing('ABCDEFGHJK', {owner: 'ws_a', user, kind: 'extension'});
    const claims = await Promise.all([store.takePairing('ABCDEFGHJK', 'extension'), store.takePairing('ABCDEFGHJK', 'extension')]);
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(claims.find(Boolean)).toMatchObject({owner: 'ws_a', user});
  });
  it('limits linked browsers and counts attempts inside a window', async () => {
    const added = [];
    for (let i = 0; i < 11; i++) added.push(await store.addDevice('token-' + i, 'ws_limit', 'Chrome'));
    expect(added.filter(Boolean)).toHaveLength(10);
    const allowed = [];
    for (let i = 0; i < 4; i++) allowed.push(await store.allow('test', 'one', 3, 60_000));
    expect(allowed).toEqual([true, true, true, false]);
    expect(await store.allow('test', 'two', 3, 60_000)).toBe(true);
    await store.sweep();
  });
  if (kind === 'postgres') it('stores no usable code or token, and deletes only workspaces that nothing can open', async () => {
    await store.putPairing('ZZZZZZZZZZ', {owner: 'ws_kept', user, kind: 'phone'});
    await store.addDevice('secret-token', 'ws_linked', 'Chrome');
    const dump = JSON.stringify([(await db!.query('SELECT * FROM catalyst_pairing')).rows, (await db!.query('SELECT * FROM catalyst_companion')).rows]);
    expect(dump).not.toContain('ZZZZZZZZZZ');
    expect(dump).not.toContain('secret-token');
    for (const owner of ['ws_kept', 'ws_linked', 'ws_orphan', '21BCE0001', 'wsX']) await db!.query('INSERT INTO catalyst_students (owner) VALUES ($1)', [owner]);
    await store.sweep();
    expect((await db!.query<{owner: string}>('SELECT owner FROM catalyst_students ORDER BY owner')).rows.map(row => row.owner).sort()).toEqual(['21BCE0001', 'wsX', 'ws_kept', 'ws_linked']);
  });
  if (kind === 'postgres') it('works end to end on the shared database', async () => {
    vi.spyOn(persistence, 'sharedStorage').mockReturnValue(shared);
    const cookie = await workspace(), token = await device(cookie);
    expect((await call('/api/v1/companion/ingest', lms(), {Authorization: 'Bearer ' + token})).status).toBe(200);
    expect(await waiting(cookie)).toHaveLength(1);
    const {code} = await (await call('/api/v1/companion/pairing', {kind: 'phone'}, {Cookie: cookie})).json();
    expect(await waiting(cookieOf(await call('/api/v1/companion/link', {code})))).toHaveLength(1);
  });
});
