// @vitest-environment happy-dom
import React from 'react';
import {act, cleanup, render, screen, waitFor} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import type {StudyTask} from '../../src/domain/studyPlan.js';
import {offlineScheduleKey} from '../../src/ui/offlineSchedule.js';
import {AppProvider, useApp} from '../../src/ui/context/AppContext.js';

const tasks = (done: string[] = []): StudyTask[] => ['m1', 'm2', 'm3'].map(id => ({id, title: id, done: done.includes(id)}) as StudyTask);
const tick = (id: string) => (list: StudyTask[]) => list.map(task => task.id === id ? {...task, done: true} : task);
const workspace = (studentId: string, over: object = {}) => ({user: {id: studentId, studentId, name: studentId, vtopConnected: true}, events: [], changes: [], notifications: [], health: {},
  statusReports: {}, dailySync: {available: true, enabled: false}, studyPlans: [], expiresAt: Date.now() + 3_600_000, ...over});
let app: ReturnType<typeof useApp>;
function Probe() { app = useApp(); return <p>{app.currentUser?.studentId ?? 'nobody'}: {app.studyPlans.map(plan => plan.tasks.filter(task => task.done).map(task => task.id).join()).join(' / ')}</p>; }
const done = () => app.studyPlans.find(plan => plan.examId === 'e1')?.tasks.filter(task => task.done).map(task => task.id);

/** Another device has already ticked m3. */
let server: {rev: number; tasks: StudyTask[]}, online: boolean, current: ReturnType<typeof workspace>;
beforeEach(() => {
  server = {rev: 1, tasks: tasks(['m3'])}; online = true; current = workspace('A');
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
  vi.stubGlobal('fetch', vi.fn(async (path: string, init?: RequestInit) => {
    if (path === '/api/classrooms') return Response.json({rooms: [], personalEvents: []});
    if (path === '/api/v1/workspace') return Response.json(current);
    if (!path.startsWith('/api/v1/study-plans/')) return Response.json({});
    if (!online) return Response.json({message: 'Unavailable'}, {status: 503});
    const body = JSON.parse(String(init!.body));
    if (body.rev !== server.rev) return Response.json({plan: {examId: 'e1', ...server}}, {status: 409});
    server = {rev: server.rev + 1, tasks: body.tasks};
    return Response.json({plan: {examId: 'e1', ...server}});
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); localStorage.clear(); });

describe('Saving a study list', () => {
  it('keeps every quick change when another device saved first, also in the offline copy', async () => {
    render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText(/^A:/);
    act(() => { app.changeStudyPlan('e1', tasks(), tick('m1')); app.changeStudyPlan('e1', tasks(), tick('m2')); });
    await waitFor(() => expect(server.tasks.filter(task => task.done).map(task => task.id)).toEqual(['m1', 'm2', 'm3']));
    await waitFor(() => expect(done()).toEqual(['m1', 'm2', 'm3']));
    await waitFor(() => expect(JSON.parse(localStorage.getItem(offlineScheduleKey)!).studyPlans).toMatchObject([{examId: 'e1', rev: server.rev}]));
  });
  it('keeps a saved tick when an older refresh answers after it', async () => {
    current = workspace('A', {studyPlans: [{examId: 'e1', ...server}]});
    render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText('A: m3');
    act(() => app.changeStudyPlan('e1', tasks(), tick('m1')));
    await waitFor(() => expect(server.rev).toBe(2));
    await waitFor(() => expect(app.studyPlans[0]?.rev).toBe(2));
    await act(() => app.refreshData());
    expect(done()).toEqual(['m1', 'm3']);
  });
  it('keeps the review tray in the offline copy', async () => {
    const review = [{id: 'c1', key: 'lms.vit.ac.in/7', title: 'Synthetic', teachers: [], reason: 'no_timetable', items: []}];
    current = workspace('A', {review});
    const view = render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText(/^A:/);
    await waitFor(() => expect(JSON.parse(localStorage.getItem(offlineScheduleKey)!).review).toEqual(review));
    view.unmount();
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    vi.mocked(fetch).mockRejectedValue(new TypeError('offline'));
    render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText(/^A:/);
    await waitFor(() => expect(app.review).toEqual(review));
  });
  it('goes back to the saved list when a change could not be saved', async () => {
    current = workspace('A', {studyPlans: [{examId: 'e1', ...server}]});
    render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText('A: m3');
    online = false;
    act(() => app.changeStudyPlan('e1', tasks(), tick('m1')));
    expect(done()).toEqual(['m1', 'm3']);
    await waitFor(() => expect(app.feedbackMessage?.text).toMatch(/not saved/));
    expect(done()).toEqual(['m3']);
  });
  it('shows nothing of the previous workspace after a code opens another one', async () => {
    render(<AppProvider><Probe/></AppProvider>);
    await screen.findByText(/^A:/);
    let answer!: () => void;
    const slow = new Promise<void>(resolve => { answer = resolve; }), answered = vi.mocked(fetch).getMockImplementation()!;
    vi.mocked(fetch).mockImplementation(async (path, init) => { if (String(path).includes('study-plans')) await slow; return answered(path, init); });
    act(() => app.changeStudyPlan('e1', tasks(), tick('m1')));
    current = workspace('B');
    await act(() => app.refreshData());
    expect(app.studyPlans).toEqual([]);
    await act(async () => { answer(); await Promise.resolve(); });
    await act(() => new Promise(resolve => setTimeout(resolve, 20)));
    expect(app.studyPlans).toEqual([]);
  });
});
