// @vitest-environment happy-dom
import React from 'react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {cleanup, fireEvent, render, screen, within} from '@testing-library/react';
import type {CanonicalEvent} from '../../src/ui/types.js';

const state = vi.hoisted(() => ({app: {} as Record<string, any>}));
vi.mock('../../src/ui/context/AppContext.js', () => ({useApp: () => state.app}));
import {timeLeft} from '../../src/ui/components/Phone.js';
import {DashboardScreen} from '../../src/ui/screens/DashboardScreen.js';
import {ExamsScreen} from '../../src/ui/screens/ExamsScreen.js';
import {ArrivalAnnouncement} from '../../src/ui/components/Arrivals.js';
import {DeadlinesScreen} from '../../src/ui/screens/DeadlinesScreen.js';
import {CoursesScreen, CourseDetailScreen} from '../../src/ui/screens/CoursesScreen.js';
import {UpdatesScreen} from '../../src/ui/screens/UpdatesScreen.js';
import {upcomingStops} from '../../src/ui/timeline.js';

const NOW = Date.parse('2027-01-04T09:00:00+05:30');
const event = (id: string, extra: object) => ({id, sourceEventId: id, status: 'scheduled', courseCode: 'TEST1001', courseTitle: 'Synthetic Systems', ...extra}) as unknown as CanonicalEvent;
const exam = event('exam', {origin: 'vtop', kind: 'cat', title: 'CAT 1', startsOn: '2027-01-07', startsAt: '09:30', endsAt: '11:00', venue: 'AB1 204', seatNo: '41'});
const work = event('work', {origin: 'lms', kind: 'da', title: 'Fictional assignment', dueAt: '2027-01-04T18:29:00.000Z', submissionUrl: 'https://lms.vit.ac.in/mod/assign/view.php?id=1'});

describe('phone screens (fictional records only)', () => {
  beforeEach(() => {
    vi.useFakeTimers({now: NOW, toFake: ['Date']});
    vi.stubGlobal('matchMedia', () => ({matches: true, addEventListener: () => {}, removeEventListener: () => {}}));
    state.app = {events: [exam, work], materials: [], changes: [], notifications: [], sourceReports: {vtop: {status: 'live_synced', isConfigured: true}}, review: [], navigateTo: vi.fn(), isOffline: false,
      markNotificationRead: vi.fn(), markAllNotificationsRead: vi.fn(),
      timetable: {registrations: [{courseCode: 'TEST1001', classId: 'C1', courseTitle: 'Synthetic Systems', faculty: 'Iris Example', slot: 'A1+TA1'}]}};
  });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('counts the time left in the largest unit that helps', () => {
    const [due, cat] = upcomingStops([exam, work], NOW);
    expect(timeLeft(due!, NOW)).toEqual(['14', 'hours']);
    expect(timeLeft(cat!, NOW)).toEqual(['3', 'days']);
    expect(timeLeft(due!, due!.at - 40 * 60_000)).toEqual(['40', 'min']);
    expect(timeLeft(cat!, NOW + 2 * 86_400_000)).toEqual(['1', 'day']);
    expect(timeLeft({...due!, clock: undefined}, NOW)).toEqual(['', 'Today']);
  });
  it('opens Home with the time left, then the chosen day', () => {
    render(<DashboardScreen/>);
    expect(screen.getByRole('heading', {level: 1}).textContent).toBe('14 hours Fictional assignment');
    const week = screen.getByRole('region', {name: 'This week'});
    expect(within(week).getByText('Fictional assignment')).toBeDefined();
    fireEvent.click(within(week).getByRole('button', {name: 'Thursday, 7 January'}));
    expect(within(week).queryByText('Fictional assignment')).toBeNull();
    expect(within(week).getByText('AB1 204, seat 41')).toBeDefined();
  });
  it('says each thing once on Home, and never cuts off the room and seat', () => {
    render(<DashboardScreen/>);
    const ahead = within(screen.getByRole('list', {name: 'What is next'}));
    expect(ahead.queryByText('Next deadline')).toBeNull();
    expect(ahead.getByText('Next exam')).toBeDefined();
    const coming = screen.getByRole('region', {name: 'Coming up'});
    expect(within(coming).queryByText('Fictional assignment')).toBeNull();
    expect(coming.querySelector('.p-place')?.textContent).toBe('AB1 204, seat 41');
  });
  it('asks about unclear work before the list, not below it', () => {
    state.app.review = [{id: 'r', key: 'k', source: 'lms', title: 'Shared page', teachers: [], reason: 'teacher_missing', suggestedClassIds: ['C1'], items: []}];
    render(<DeadlinesScreen/>);
    expect(screen.getAllByRole('heading', {level: 2}).map(heading => heading.textContent)).toEqual(['Quick check', 'This week']);
  });
  it('shows the first files of a course and the rest on request', () => {
    state.app.selectedCourseCode = 'TEST1001';
    state.app.materials = Array.from({length: 9}, (_, index) => event(`lms:x:material:${index + 1}`, {origin: 'lms', kind: 'material', title: `Notes ${index + 1}`}));
    render(<CourseDetailScreen/>);
    const files = screen.getByRole('region', {name: 'Course material'});
    expect(within(files).getAllByRole('listitem')).toHaveLength(6);
    fireEvent.click(within(files).getByRole('button', {name: 'Show all 9'}));
    expect(within(files).getAllByRole('listitem')).toHaveLength(9);
  });
  it('leads from the upload card to the uploads and does not show it again', () => {
    localStorage.clear();
    state.app.materials = [1, 2].map(number => event(`lms:x:material:${number}`, {origin: 'lms', kind: 'material', title: `New ${number}`, arrivedAt: '2027-01-04T02:00:00.000Z'}));
    const scroll = vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    render(<><DashboardScreen/><ArrivalAnnouncement/></>);
    fireEvent.click(screen.getByRole('button', {name: 'See them'}));
    expect((scroll.mock.contexts[0] as Element).textContent).toBe('From your teachers');
    expect(screen.queryByRole('complementary', {name: 'New uploads'})).toBeNull();
    scroll.mockRestore();
  });
  it('shows an exam as a ticket with its time, room and seat, and says what is missing', () => {
    state.app.events = [exam, {...exam, id: 'later', startsOn: '2027-01-09', venue: undefined, seatNo: undefined}];
    render(<ExamsScreen/>);
    const [first, second] = [...document.querySelectorAll<HTMLElement>('.p-ticket')];
    expect(first!.textContent).toContain('Room' + 'AB1 204');
    expect(first!.textContent).toContain('Seat' + '41');
    expect(first!.getAttribute('href')).toBe('/exams/exam');
    expect(within(second!).getAllByText('Not yet')).toHaveLength(2);
  });
  it('opens a course from its whole row', () => {
    render(<CoursesScreen/>);
    const row = within(screen.getByRole('region', {name: 'All courses'})).getByRole('link', {name: /Synthetic Systems/});
    expect(row.getAttribute('href')).toBe('/courses/TEST1001');
    expect(row.querySelector('strong')?.textContent).toBe('TEST1001 Synthetic Systems');
    expect(row.querySelector('strong .sr-only')?.textContent).toBe(' Synthetic Systems');
    expect(within(row).getByText('Iris Example')).toBeDefined();
  });
  it('marks a notification read when its row is opened', () => {
    state.app.notifications = [{id: 'n1', eventId: 'exam', notificationType: 'new_event', title: 'New CAT', body: 'CAT 1', isRead: false, createdAt: '2027-01-04T03:00:00Z'}];
    render(<UpdatesScreen/>);
    fireEvent.click(screen.getByRole('link', {name: /New CAT/}));
    expect(state.app.markNotificationRead).toHaveBeenCalledWith('n1');
  });
});
