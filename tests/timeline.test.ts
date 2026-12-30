import {describe, expect, it} from 'vitest';
import {byDay, dayName, examDataIsStale, upcomingStops} from '../src/ui/timeline.js';
import {matchCourseSubjects} from '../src/connectors/moodle/matchCourses.js';
import type {CanonicalEvent} from '../src/domain/types.js';

const now = Date.parse('2026-12-30T12:00:00+05:30');
const event = (over: Partial<CanonicalEvent>) => ({id: over.title, status: 'scheduled', title: 'x', ...over}) as CanonicalEvent;

describe('the semester line', () => {
  it('orders exams, assignments and quizzes by when they happen', () => {
    const stops = upcomingStops([
      event({title: 'exam', origin: 'vtop', startsOn: '2027-01-05', startsAt: '09:30', endsAt: '11:00'}),
      event({title: 'assignment', origin: 'lms', dueAt: '2027-01-01T18:29:00Z'}),
      event({title: 'opens later', origin: 'vitol', startsOn: '2027-01-02', startsAt: '10:00', dueAt: '2027-01-03T10:00:00Z'}),
      event({title: 'open now', origin: 'vitol', startsOn: '2026-12-29', startsAt: '10:00', dueAt: '2026-12-30T15:00:00Z'}),
    ], now);
    expect(stops.map(stop => [stop.event.title, stop.verb, stop.day])).toEqual([
      ['open now', 'closes', '2026-12-30'], ['assignment', 'is due', '2027-01-01'], ['opens later', 'opens', '2027-01-02'], ['exam', 'starts', '2027-01-05']]);
  });
  it('keeps an exam until it ends and drops finished, cancelled and undated work', () => {
    const titles = upcomingStops([
      event({title: 'running', origin: 'vtop', startsOn: '2026-12-30', startsAt: '11:00', endsAt: '12:30'}),
      event({title: 'over', origin: 'vtop', startsOn: '2026-12-30', startsAt: '09:00', endsAt: '10:30'}),
      event({title: 'submitted', origin: 'lms', dueAt: '2027-01-01T00:00:00Z', status: 'completed'}),
      event({title: 'cancelled', origin: 'vtop', startsOn: '2027-01-02', status: 'cancelled'}),
      event({title: 'undated', origin: 'lms'}),
    ], now).map(stop => stop.event.title);
    expect(titles).toEqual(['running']);
  });
  it('mentions old exam data only when an exam is close', () => {
    const exam = (startsOn: string) => upcomingStops([event({title: 'e', origin: 'vtop', startsOn})], now);
    expect(examDataIsStale(exam('2027-01-05'), '2026-12-25T00:00:00Z', now)).toBe(true);
    expect(examDataIsStale(exam('2027-01-05'), '2026-12-29T00:00:00Z', now)).toBe(false);
    expect(examDataIsStale(exam('2027-03-05'), '2026-12-25T00:00:00Z', now)).toBe(false);
    expect(examDataIsStale([], '2026-12-25T00:00:00Z', now)).toBe(false);
  });
  it('uses the India day, and does not invent a time that was not published', () => {
    const [late, dayOnly] = upcomingStops([event({title: 'late', origin: 'lms', dueAt: '2026-12-30T20:00:00Z'}), event({title: 'day', origin: 'lms', calendarDate: '2027-01-04'})], now);
    expect(late).toMatchObject({day: '2026-12-31', clock: '1:30 am'});
    expect(dayOnly!.clock).toBeUndefined();
    expect(dayName('2026-12-31', now)).toBe('tomorrow');
    expect(byDay([late!, dayOnly!])).toHaveLength(2);
  });
});

it('matches VITOL courses however the portal writes the term', () => {
  const registrations = [{classId: 'CH1', courseCode: 'BACHY101'}];
  const matches = (fullname: string) => matchCourseSubjects([{id: 1, fullname, shortname: 'x'}], registrations, 'Winter Semester 2026-27', true).size;
  for (const term of ['Winter Semester 2026-27', 'WINTER SEMESTER - 2026–2027', 'Winter Semester 2026–27', 'WINSEM 2026-27']) expect(matches('BACHY101 ' + term), term).toBe(1);
  for (const term of ['Winter Semester 2025-26', 'Fall Semester 2026-27', 'WINTER SEMESTER - 2025–2026']) expect(matches('BACHY101 ' + term), term).toBe(0);
});
