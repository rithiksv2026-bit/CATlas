// @vitest-environment happy-dom
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import type {CanonicalEvent} from '../../src/ui/types.js';

const state = vi.hoisted(() => ({app: {} as Record<string, any>}));
vi.mock('../../src/ui/context/AppContext.js', () => ({useApp: () => state.app}));
import {DashboardScreen} from '../../src/ui/screens/DashboardScreen.js';

const NOW = Date.parse('2027-01-02T09:00:00+05:30'); // A Saturday.
const record = (id: string, extra: object) => ({id, sourceEventId: id, status: 'scheduled', courseCode: 'TEST1001', courseTitle: 'Synthetic Systems', ...extra}) as unknown as CanonicalEvent;
const file = (number: number, title: string, extra: object = {}) => record(`lms:lms.vit.ac.in:material:${number}`, {origin: 'lms', kind: 'material', title, submissionUrl: `https://lms.vit.ac.in/mod/resource/view.php?id=${number}`, ...extra});
const entry = (date: string, type: string, title: string) => ({id: date, date, type, title, category: type, semesterId: 'CH1'});

describe('Home (fictional records only)', () => {
  beforeEach(() => {
    vi.useFakeTimers({now: NOW, toFake: ['Date']});
    vi.stubGlobal('matchMedia', () => ({matches: false, addEventListener: () => {}, removeEventListener: () => {}}));
    state.app = {events: [], materials: [], review: [], navigateTo: vi.fn(), isOffline: false, academicCalendar: [], dailySync: {available: true, enabled: false}, setDailySync: vi.fn(async () => {}),
      sourceReports: {vtop: {status: 'live_synced', isConfigured: true, lastSuccessfulSyncAt: '2027-01-02T03:00:00.000Z'}, lms: {status: 'live_synced', isConfigured: true, lastSuccessfulSyncAt: '2027-01-02T03:00:00.000Z'}},
      timetable: {registrations: [{courseCode: 'TEST1001', classId: 'C1', courseTitle: 'Synthetic Systems', faculty: 'Iris Example', slot: 'A1+TA1'}]}};
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });
  const posts = () => within(screen.getByRole('region', {name: /your teachers/})).queryAllByRole('link').map(link => link.querySelector('strong')?.textContent).filter(Boolean);

  it('shows what teachers posted before the first sync, one of each course first', () => {
    state.app.materials = [file(11, 'Old notes'), file(12, 'Newer notes'), file(5, 'Other course', {courseCode: 'TEST2000'})];
    render(<DashboardScreen/>);
    expect(screen.getByRole('heading', {name: 'From your teachers'})).toBeDefined();
    expect(posts()).toEqual(['Newer notes', 'Other course', 'Old notes']);
    expect(screen.queryByText('New')).toBeNull();
  });
  it('puts new posts first and marks them', () => {
    state.app.materials = [file(12, 'Seen before'), file(3, 'Just added', {arrivedAt: '2027-01-02T02:00:00.000Z'})];
    render(<DashboardScreen/>);
    expect(screen.getByRole('heading', {name: 'From your teachers'})).toBeDefined();
    expect(posts()).toEqual(['Just added', 'Seen before']);
    expect(screen.getAllByText('New')).toHaveLength(1);
  });
  it('offers automatic checks until they are on, and a way back in when LMS signed out', () => {
    const view = render(<DashboardScreen/>);
    fireEvent.click(screen.getByRole('button', {name: 'Check automatically'}));
    expect(state.app.setDailySync).toHaveBeenCalledWith(true);
    state.app = {...state.app, sourceReports: {...state.app.sourceReports, lms: {status: 'auth_required', isConfigured: false}}};
    view.rerender(<DashboardScreen/>);
    expect(screen.queryByRole('button', {name: 'Check automatically'})).toBeNull();
    expect(screen.getByRole('link', {name: 'Connect LMS'}).getAttribute('href')).toBe('/sources');
  });
  it('highlights the next exam, deadline and holiday, and says when there is none', () => {
    state.app.academicCalendar = [entry('2027-01-03', 'holiday', 'Sunday'), entry('2027-01-14', 'holiday', 'Harvest festival')];
    const view = render(<DashboardScreen/>);
    const cards = () => within(screen.getByRole('list', {name: 'What is next'})).getAllByRole('link').map(link => link.textContent);
    expect(cards()[0]).toContain('No exams published');
    expect(cards()[1]).toContain('Nothing due');
    expect(cards()[2]).toBe('Next holiday12 daysHarvest festivalThu, 14 Jan');
    state.app = {...state.app, events: [record('x', {origin: 'vtop', kind: 'cat', title: 'CAT 1', startsOn: '2027-01-07', startsAt: '09:30', venue: 'AB1 204'}), record('y', {origin: 'lms', kind: 'da', title: 'Fictional assignment', dueAt: '2027-01-05T18:29:00.000Z'})]};
    view.rerender(<DashboardScreen/>);
    expect(cards()[0]).toContain('5 days');
    expect(cards()[1]).toContain('3 daysFictional assignment');
  });
  it('shows the next class day on a weekend and skips a holiday', () => {
    const view = render(<DashboardScreen/>);
    expect(screen.getByRole('heading', {name: 'Classes on Monday'})).toBeDefined();
    state.app = {...state.app, academicCalendar: [entry('2027-01-04', 'holiday', 'Founders day')]};
    view.rerender(<DashboardScreen/>);
    expect(screen.getByRole('heading', {name: 'Classes on Wednesday'})).toBeDefined();
  });
});
