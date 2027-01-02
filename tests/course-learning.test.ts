import {afterAll, beforeAll, beforeEach, describe, expect, it, vi} from 'vitest';
import type {Server} from 'node:http';
import {app, appSessions, localCompanion, repository} from '../src/server.js';
import {compatibleFaculty, matchCourses} from '../src/connectors/moodle/matchCourses.js';
import {settlePortalWork, type CourseRule} from '../src/domain/courseLearning.js';
import {classMeetings} from '../src/domain/vitSlots.js';
import {defaultTasks} from '../src/domain/studyPlan.js';
import type {CanonicalEvent} from '../src/domain/types.js';

const timetable = {semesterId: 'CH20262705', semesterLabel: 'Winter Semester 2026-27', registrations: [
  {courseCode: 'TEST1001', classId: 'CH001', courseTitle: 'Synthetic Programming', faculty: '9001 - RAMESH KUMAR S - SCOPE', slot: 'A1+TA1'},
  {courseCode: 'TEST2002', classId: 'CH002', courseTitle: 'Synthetic Circuits', faculty: '9002 - NILA SAMPLE - SENSE', slot: 'L31+L32'},
]};
const work = (over: Partial<CanonicalEvent> = {}): CanonicalEvent => ({id: 'e1', origin: 'lms', sourceEventId: 'lms:lms.vit.ac.in:activity:assign:501', ownerUserId: 'S1', kind: 'da',
  title: 'DA 1', courseCode: 'TEST1001', classId: 'COURSE-7', status: 'scheduled', provenance: 'official', currentVersion: 1, materialHash: 'x', timezone: 'Asia/Kolkata',
  lastVerifiedAt: '2030-01-01T00:00:00.000Z', createdAt: '2030-01-01T00:00:00.000Z', dueAt: '2090-01-05T18:29:00.000Z', semesterVerification: 'unverified',
  portalCourse: {key: 'lms.vit.ac.in/7', title: 'TEST1001 Synthetic Programming', teachers: ['Someone Else']}, reviewReason: 'teacher_differs', ...over});

describe('Teacher names written another way', () => {
  it.each([
    ['K. S. Ramesh', 'RAMESH KUMAR S'], ['Dr. Ramesh K S', '9001 - RAMESH KUMAR S - SCOPE'.split(' - ')[1]!],
    ['Senthil Kumar', 'SENTHILKUMAR'], ['Venkatesan Ramesh', 'VENKATESSAN RAMESH'],
  ])('accepts %s for %s', (portal, vtop) => expect(compatibleFaculty(portal, vtop)).toBe(true));
  it.each([
    ['Ramesh Kumar', 'RAMESH KUMAR S'], ['Ramesh Gupta S', 'RAMESH KUMAR S'], ['K S', 'RAMESH KUMAR S'], ['Kavitha R', 'KAVITA R'], ['', 'RAMESH'], ['Venkatesan R', 'VENKATESSAN R'], ['R Kumar', 'S Kumar'],
  ])('does not accept %s for %s', (portal, vtop) => expect(compatibleFaculty(portal, vtop)).toBe(false));
  it('uses another spelling only when it points to one timetable teacher', () => {
    const course = {id: 1, fullname: 'TEST1001', shortname: 'A', teachers: 'Teacher: R Kumar'};
    const row = (classId: string, faculty: string) => ({courseCode: 'TEST1001', classId, faculty});
    expect(matchCourses([course], [row('CH1', 'RAMESH KUMAR')], true).get(1)?.classId).toBe('CH1');
    expect(matchCourses([course], [row('CH1', 'RAMESH KUMAR'), row('CH2', 'RAVI KUMAR')], true).size).toBe(0);
  });
});

describe('Work that VTOP confirms', () => {
  const rule = (over: Partial<CourseRule> = {}): CourseRule => ({id: 'r1', key: 'lms.vit.ac.in/7', title: 'x', teachers: ['Someone Else'], decision: 'trust', classIds: ['CH001'], createdAt: '', ...over});
  const taughtBy = (teachers: string[], over: Partial<CanonicalEvent> = {}) => work({...over, portalCourse: {...work().portalCourse!, teachers}});
  it('leaves out other teachers and courses that VTOP does not list, without asking', () => {
    for (const event of [work(), taughtBy(['Someone Else', 'Another Person']), taughtBy(['Ramesh Gupta S']),
      work({portalCourse: {key: 'lms.vit.ac.in/9', title: 'TEST9009 Synthetic Poetry', teachers: []}})])
      expect(settlePortalWork([event], [], timetable)).toEqual({shown: [], review: []});
  });
  it('asks when the name is close to the timetable teacher', () => {
    for (const name of ['Ramesh Kumar', 'Ramesh']) expect(settlePortalWork([taughtBy([name])], [], timetable).review).toMatchObject([{suggestedClassIds: ['CH001']}]);
  });
  it('asks about any teacher when VTOP names none for the course', () => {
    const unnamed = {...timetable, registrations: [{...timetable.registrations[0]!, faculty: ''}]};
    expect(settlePortalWork([work()], [], unnamed).review).toMatchObject([{suggestedClassIds: ['CH001']}]);
  });
  it('suggests only the class of the own teacher when several share a page', () => {
    const two = {...timetable, registrations: [...timetable.registrations, {...timetable.registrations[0]!, classId: 'CH003', faculty: '9003 - OMAR SAMPLE - SCOPE'}]};
    expect(settlePortalWork([taughtBy(['Ramesh Kumar S', 'Someone Else'], {reviewReason: 'teacher_missing'})], [], two).review).toMatchObject([{suggestedClassIds: ['CH001']}]);
  });
  it('holds work on a page that several teachers share', () => {
    const {shown, review} = settlePortalWork([taughtBy(['Ramesh Kumar S', 'Someone Else'], {reviewReason: 'teacher_missing'})], [], timetable);
    expect(shown).toEqual([]);
    expect(review).toMatchObject([{key: 'lms.vit.ac.in/7', reason: 'teacher_missing', suggestedClassIds: ['CH001'], items: [{id: 'e1', title: 'DA 1'}]}]);
  });
  it('keeps teachers apart when they share one portal course', () => {
    const shared = (id: string, teacher: string) => work({id, reviewReason: 'no_timetable', portalCourse: {key: 'lms.vit.ac.in/7', title: 'TEST1001 Synthetic Programming', teachers: [teacher]}});
    for (const events of [[shared('theirs', 'Someone Else'), shared('mine', 'Ramesh Kumar S')], [shared('mine', 'Ramesh Kumar S'), shared('theirs', 'Someone Else')]]) {
      const {shown, review} = settlePortalWork(events, [], timetable);
      expect(shown.map(event => event.id)).toEqual(['mine']);
      expect(review).toEqual([]);
    }
  });
  it('drops work that was confirmed for another semester', () => {
    const old = work({semesterVerification: 'verified', semesterId: 'CH20262701', classId: 'CH001', reviewReason: undefined});
    expect(settlePortalWork([old], [], timetable)).toEqual({shown: [], review: []});
  });
  it('remembers a trusted course, but not for another teacher', () => {
    expect(settlePortalWork([work()], [rule()], timetable).shown).toMatchObject([{classId: 'CH001', matchedBy: 'learned', semesterVerification: 'verified', faculty: timetable.registrations[0]!.faculty}]);
    const moved = work({portalCourse: {...work().portalCourse!, teachers: ['New Person']}});
    expect(settlePortalWork([moved], [rule()], timetable)).toEqual({shown: [], review: []});
    const unread = work({portalCourse: {...work().portalCourse!, teachers: []}});
    expect(settlePortalWork([unread], [rule()], timetable).shown).toHaveLength(1);
  });
  it('does not carry a trusted course into a semester without that class', () => {
    expect(settlePortalWork([work()], [rule({classIds: ['CH999']})], timetable).shown).toEqual([]);
  });
  it('hides an ignored course everywhere', () => {
    expect(settlePortalWork([work()], [rule({decision: 'ignore', classIds: undefined})], timetable)).toEqual({shown: [], review: []});
  });
  it('places items that were read before the first VTOP sync', () => {
    const early = work({reviewReason: 'no_timetable', portalCourse: {...work().portalCourse!, teachers: ['K. S. Ramesh']}});
    expect(settlePortalWork([early], []).review[0]?.reason).toBe('no_timetable');
    expect(settlePortalWork([early], [], timetable).shown).toMatchObject([{classId: 'CH001', matchedBy: 'teacher'}]);
  });
  it('does not pick a teacher for a course that several teachers share', () => {
    const shared = work({reviewReason: 'teacher_missing', portalCourse: {...work().portalCourse!, teachers: ['K. S. Ramesh', 'Someone Else']}});
    expect(settlePortalWork([shared], [], timetable)).toMatchObject({shown: [], review: [{reason: 'teacher_missing'}]});
  });
  it('stops showing verified work when VTOP names another teacher or the course is dropped', () => {
    const verified = work({semesterVerification: 'verified', classId: 'CH001', faculty: 'OLD TEACHER', semesterId: timetable.semesterId});
    expect(settlePortalWork([verified], [], timetable)).toEqual({shown: [], review: []});
    expect(settlePortalWork([{...verified, classId: 'CH777', courseCode: 'TEST9009', portalCourse: {...work().portalCourse!, title: 'TEST9009'}}], [], timetable)).toEqual({shown: [], review: []});
  });
  it('does not ask about finished work', () => {
    expect(settlePortalWork([work({dueAt: '2020-01-01T00:00:00.000Z'}), work({id: 'e2', status: 'completed'})], [], timetable)).toEqual({shown: [], review: []});
  });
});

describe('Slots and study lists', () => {
  it('reads theory and lab slots, and joins back-to-back lab periods', () => {
    expect(classMeetings('A1+TA1 - AB1 205').meetings.map(m => [m.day, m.startsAt, m.endsAt, m.code])).toEqual([['Mon', '08:00', '08:50', 'A1'], ['Wed', '08:55', '09:45', 'A1'], ['Fri', '09:50', '10:40', 'TA1']]);
    expect(classMeetings('L31+L32').meetings).toEqual([{day: 'Mon', startsAt: '14:00', endsAt: '15:40', code: 'L31+L32', lab: true}]);
    expect(classMeetings('L60').meetings).toMatchObject([{day: 'Fri', startsAt: '18:30'}]);
  });
  it('never invents a time for a slot it does not know', () => {
    expect(classMeetings('TEE1+A1')).toMatchObject({unknown: ['TEE1'], meetings: [{code: 'A1'}, {code: 'A1'}]});
    expect(classMeetings(undefined)).toEqual({meetings: [], unknown: []});
  });
  it.each([['cat', 'CAT 1', ['Module 1', 'Module 2', 'Module 3']], ['cat', 'CAT-II', ['Module 4', 'Module 5']], ['fat', 'FAT', [1, 2, 3, 4, 5, 6, 7].map(n => `Module ${n}`)], ['exam', 'Quiz', []]] as const)(
    'starts a %s list for %s', (kind, title, modules) => expect(defaultTasks({kind, title}).map(task => task.title)).toEqual([...modules, 'Past papers']));
});

describe('Review choices and study plans over the API', () => {
  let server: Server, base: string;
  beforeAll(async () => { server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); base = `http://127.0.0.1:${(server.address() as {port: number}).port}`; });
  afterAll(() => { server.close(); });
  beforeEach(() => { vi.restoreAllMocks(); repository.clearAll(); appSessions.clear(); localCompanion.reset(); });
  const call = (path: string, method: string, body?: unknown, headers: Record<string, string> = {}) => fetch(base + '/api/v1/' + path, {method,
    headers: {...(body === undefined ? {} : {'Content-Type': 'application/json'}), ...headers}, body: body === undefined ? undefined : JSON.stringify(body)});
  async function student() {
    const Cookie = /catalyst_session=[^;]+/.exec((await call('workspaces', 'POST', {})).headers.get('set-cookie')!)![0];
    const {code} = await (await call('companion/pairing', 'POST', {kind: 'extension'}, {Cookie})).json();
    const Authorization = 'Bearer ' + (await (await call('companion/claim', 'POST', {code, label: 'Test'})).json()).token;
    const upload = (body: object) => call('companion/ingest', 'POST', {v: 1, partial: false, ...body}, {Authorization});
    const state = async () => (await call('workspace', 'GET', undefined, {Cookie})).json();
    return {Cookie, upload, state};
  }
  const vtop = {source: 'vtop', host: 'vtopcc.vit.ac.in', semesterId: timetable.semesterId, semesters: [{id: timetable.semesterId, label: timetable.semesterLabel}], registrations: timetable.registrations,
    events: [{sourceEventId: 'vtop:cat1', kind: 'cat', title: 'CAT 1', courseCode: 'TEST1001', classId: 'CH001', status: 'scheduled', startsOn: '2090-02-01', semesterId: timetable.semesterId}]};
  const lms = {source: 'lms', host: 'lms.vit.ac.in', events: [{sourceEventId: 'lms:lms.vit.ac.in:activity:assign:501', kind: 'da', title: 'DA 1', courseCode: 'TEST1001', classId: 'COURSE-7', status: 'scheduled',
    dueAt: '2090-01-05T18:29:00.000Z', reviewReason: 'teacher_missing', portalCourse: {...work().portalCourse, teachers: ['Ramesh Kumar S', 'Someone Else']}}]};

  it('keeps a held item off every list until the student trusts its course, and undoes that on request', async () => {
    const me = await student();
    await me.upload(vtop);
    expect((await me.upload(lms)).status).toBe(200);
    let state = await me.state();
    expect(state.events.map((e: CanonicalEvent) => e.origin)).toEqual(['vtop']);
    expect(state.timetable.registrations).toHaveLength(2);
    const owner = repository.getAllEvents()[0]!.ownerUserId, held = repository.getAllEvents(owner).find(e => e.origin === 'lms')!;
    expect(repository.academicPushEligible(owner, held.id)).toBe(false);

    const course = state.review[0].id;
    expect((await call('course-rules', 'POST', {course, decision: 'trust', classIds: ['CH404']}, me)).status).toBe(400);
    expect((await call('course-rules', 'POST', {course, decision: 'trust', classIds: ['CH001', 'CH002']}, me)).status).toBe(400);
    expect((await call('course-rules', 'POST', {course, decision: 'trust', classIds: ['CH001']}, me)).status).toBe(201);
    state = await me.state();
    expect(state).toMatchObject({review: [], courseRules: [{decision: 'trust', classIds: ['CH001']}]});
    expect(state.events).toHaveLength(2);
    expect(repository.academicPushEligible(owner, held.id)).toBe(true);
    // A later sync keeps the choice.
    await me.upload(lms);
    expect((await me.state()).events).toHaveLength(2);

    expect((await call(`course-rules/${state.courseRules[0].id}`, 'DELETE', undefined, me)).status).toBe(200);
    expect((await me.state()).review).toHaveLength(1);
    expect(repository.academicPushEligible(owner, held.id)).toBe(false);
  });
  it('does not let one student use another student\'s course, choice or exam', async () => {
    const me = await student(), other = await student();
    await me.upload(vtop); await me.upload(lms);
    const mine = await me.state(), course = mine.review[0].id;
    expect((await call('course-rules', 'POST', {course, decision: 'ignore'}, other)).status).toBe(404);
    expect((await call('course-rules', 'POST', {course, decision: 'ignore'}, me)).status).toBe(201);
    const rule = (await me.state()).courseRules[0].id;
    expect((await call(`course-rules/${rule}`, 'DELETE', undefined, other)).status).toBe(404);
    expect((await call(`study-plans/${mine.events[0].id}`, 'PUT', {rev: 0, tasks: []}, other)).status).toBe(404);
    expect((await call('course-rules', 'POST', {course, decision: 'ignore'})).status).toBe(401);
  });
  it('saves a study list and refuses to overwrite a newer one from another device', async () => {
    const me = await student();
    await me.upload(vtop);
    const path = `study-plans/${(await me.state()).events[0].id}`, tasks = [{id: 'm1', title: ' Module\u202e 1 ', done: true}];
    expect(await (await call(path, 'PUT', {rev: 0, tasks}, me)).json()).toMatchObject({plan: {rev: 1, tasks: [{title: 'Module 1', done: true}]}});
    const late = await call(path, 'PUT', {rev: 0, tasks: []}, me);
    expect(late.status).toBe(409);
    expect((await late.json()).plan.tasks).toHaveLength(1);
    expect((await me.state()).studyPlans).toMatchObject([{rev: 1}]);
    for (const bad of [[{id: 'a', title: '', done: false}], [{id: 'a b', title: 'x', done: false}], [{id: 'a', title: 'x'}], [null], Array.from({length: 41}, (_, n) => ({id: `t${n}`, title: 'x', done: false}))]) {
      expect((await call(path, 'PUT', {rev: 1, tasks: bad}, me)).status).toBe(400);
    }
  });
});
