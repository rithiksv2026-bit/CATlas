// @vitest-environment happy-dom
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, waitFor, within} from '@testing-library/react';
import {ReviewTray} from '../../src/ui/components/ReviewTray.js';
import {StudyList} from '../../src/ui/components/StudyList.js';
import {CoursesScreen} from '../../src/ui/screens/CoursesScreen.js';
import {DashboardScreen} from '../../src/ui/screens/DashboardScreen.js';
import {reconnectSaved} from '../../src/ui/savedSignIns.js';
import {listenToConnect, setConnectWorkspace} from '../../src/ui/connect.js';
import {LandingScreen} from '../../src/ui/screens/LandingScreen.js';
import {CredentialVault} from '../../src/vault/credentialVault.js';

const state = vi.hoisted(() => ({app: null as any}));
vi.mock('../../src/ui/context/AppContext.js', () => ({useApp: () => state.app}));

const row = (courseCode: string, courseTitle: string, classId: string, slot: string, faculty: string) =>
  ({courseCode, courseTitle, classId, slot, faculty, venue: 'AB1 101', semesterId: 'CH20262701'});
const exam = {id: 'exam-1', origin: 'vtop', kind: 'cat', title: 'CAT1', courseCode: 'TEST1001', courseTitle: 'Synthetic Systems', startsOn: '2026-12-12', status: 'scheduled'} as any;

beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date']}); vi.setSystemTime(new Date('2026-11-23T05:00:00Z'));
  state.app = {
    events: [], review: [], courseRules: [], studyPlans: [], sourceReports: {}, navigateTo: vi.fn(), isOffline: false,
    decideCourse: vi.fn().mockResolvedValue(true), undoCourseRule: vi.fn().mockResolvedValue(true), changeStudyPlan: vi.fn(),
    timetable: {semesterId: 'CH20262701', savedAt: '2026-11-21T00:00:00Z', registrations: [
      row('TEST1001', 'Synthetic Systems', 'CH0001', 'A1+TA1', 'Iris Example'), row('TEST1002', 'Synthetic Maths', 'CH0002', 'B1+TB1', 'Omar Sample')]},
  };
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('course hub (fictional records only)', () => {
  const waiting = {id: 'r1', source: 'lms', title: 'TEST1002 Synthetic Maths', teachers: ['Kavi Different', 'Omar Sample'], reason: 'teacher_missing', suggestedClassIds: ['CH0002'], items: [{id: 'i1', title: 'DA 1'}]};

  it('asks only about the VTOP teacher, and sends that class', async () => {
    state.app.review = [waiting];
    render(<ReviewTray/>);
    expect(screen.getByText('Omar Sample')).toBeDefined();
    expect(document.body.textContent).not.toMatch(/Kavi Different|could not|not on your/);
    fireEvent.click(screen.getByRole('button', {name: 'Yes'}));
    await waitFor(() => expect(state.app.decideCourse).toHaveBeenCalledWith('r1', 'trust', ['CH0002']));
    await waitFor(() => expect((screen.getByRole('button', {name: 'No'}) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', {name: 'No'}));
    await waitFor(() => expect(state.app.decideCourse).toHaveBeenLastCalledWith('r1', 'ignore', undefined));
  });

  it('offers each own teacher when theory and lab have different ones', async () => {
    state.app.timetable.registrations.push(row('TEST1002', 'Synthetic Maths', 'CH0003', 'L1+L2', 'Nila Example'));
    state.app.review = [{...waiting, suggestedClassIds: ['CH0002', 'CH0003']}];
    render(<ReviewTray/>);
    fireEvent.click(screen.getByRole('button', {name: 'Nila Example'}));
    await waitFor(() => expect(state.app.decideCourse).toHaveBeenCalledWith('r1', 'trust', ['CH0003']));
  });
  it('asks for VTOP, not for a guess, before the first timetable', () => {
    state.app.timetable = undefined;
    state.app.review = [{...waiting, suggestedClassIds: [], reason: 'no_timetable'}];
    render(<ReviewTray/>);
    expect(screen.getByRole('heading', {name: 'Sync VTOP to sort these'})).toBeDefined();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('points to the waiting courses from Home', () => {
    state.app.review = [waiting];
    render(<DashboardScreen/>);
    expect(screen.getByText('Quick check for 1 course')).toBeDefined();
    expect(screen.getByRole('link', {name: 'Check'}).getAttribute('href')).toBe('/deadlines');
  });

  it('lists every VTOP course with its teacher and class times', () => {
    render(<CoursesScreen/>);
    const courses = within(screen.getByRole('region', {name: 'All courses'}));
    expect(courses.getByRole('link', {name: 'Synthetic Systems'}).getAttribute('href')).toBe('/courses/TEST1001');
    expect(courses.getByText('Iris Example')).toBeDefined();
    expect(courses.getAllByText(/^Mon.*8:00 am$/)).toHaveLength(1);
  });

  it('starts a CAT 1 revision list with modules 1 to 3 and saves a tick', () => {
    render(<StudyList exam={exam}/>);
    expect(screen.getAllByRole('checkbox').map(box => box.closest('label')?.textContent)).toEqual(['Module 1', 'Module 2', 'Module 3', 'Past papers']);
    fireEvent.click(screen.getByRole('checkbox', {name: 'Module 2'}));
    const [examId, defaults, edit] = state.app.changeStudyPlan.mock.calls[0];
    expect(examId).toBe('exam-1');
    expect(edit(defaults).filter((task: {done: boolean}) => task.done).map((task: {id: string}) => task.id)).toEqual(['m2']);
  });
});

describe('saved LMS and VITOL sign-ins', () => {
  const saved = (password: string) => vi.spyOn(CredentialVault.prototype, 'read').mockImplementation(async portal =>
    portal === 'lms' ? {username: '99TST0001', password, owner: 'mine'} : undefined);

  it('signs in again without starting its own sync, and stops after a refused password', async () => {
    saved('refused-fixture');
    const api = vi.fn(async (_path: string, _options: RequestInit) => Response.json({success: false, error: 'AUTH_EXPIRED'}, {status: 401}));
    vi.stubGlobal('fetch', api);
    await reconnectSaved(['lms', 'vitol'], {studentId: 'mine', workspace: true});
    expect(api).toHaveBeenCalledOnce();
    expect(api.mock.calls[0]![0]).toBe('/api/sources/lms/connect');
    expect(JSON.parse(String(api.mock.calls[0]![1].body))).toEqual({username: '99TST0001', password: 'refused-fixture', sync: false});
    await reconnectSaved(['lms'], {studentId: 'mine', workspace: true});
    expect(api).toHaveBeenCalledOnce();
  });

  it('never uses a sign-in that another student saved in this browser', async () => {
    saved('other-student-fixture');
    const api = vi.fn();
    vi.stubGlobal('fetch', api);
    await reconnectSaved(['lms'], {studentId: 'someone-else', workspace: true});
    expect(api).not.toHaveBeenCalled();
  });

  it('says so when the saved sign-ins wait for the PIN', async () => {
    vi.spyOn(CredentialVault.prototype, 'status').mockResolvedValue({state: 'locked', pin: true, saved: {}} as never);
    const api = vi.fn();
    vi.stubGlobal('fetch', api);
    expect(await reconnectSaved(['lms'], {studentId: 'mine'})).toBe(true);
    expect(api).not.toHaveBeenCalled();
  });

  it('tries again later when the portal was only unavailable', async () => {
    saved('unavailable-fixture');
    const api = vi.fn(async () => Response.json({success: false}, {status: 502}));
    vi.stubGlobal('fetch', api);
    await reconnectSaved(['lms'], {studentId: 'mine'});
    await reconnectSaved(['lms'], {studentId: 'mine'});
    expect(api).toHaveBeenCalledTimes(2);
  });
});

describe('CATlas Connect in a shared browser', () => {
  it('counts an extension that is linked to another workspace as not linked', () => {
    const seen: Array<{linked: boolean}> = [];
    const stop = listenToConnect(message => { if (message.status) seen.push(message.status); });
    const answer = (workspace: string) => window.dispatchEvent(new MessageEvent('message', {source: window, origin: location.origin,
      data: {from: 'catlas-connect', type: 'status', status: {linked: true, workspace, portals: {}}}}));
    setConnectWorkspace('mine');
    answer('mine'); answer('theirs');
    stop(); setConnectWorkspace(undefined);
    expect(seen.map(status => status.linked)).toEqual([true, false]);
  });
});

describe('Starting without VTOP', () => {
  it('says that it failed instead of doing nothing', async () => {
    render(<LandingScreen onOpenLogin={vi.fn()} onStart={async () => false} onLinkCode={vi.fn()}/>);
    fireEvent.click(screen.getByRole('button', {name: 'Start without VTOP'}));
    expect((await screen.findByRole('alert')).textContent).toContain('could not start');
  });
});
