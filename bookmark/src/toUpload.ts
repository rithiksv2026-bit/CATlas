import type {CompanionEvent} from '../../src/companion/types.js';
import type {CanonicalEvent} from '../../src/domain/types.js';

const cut = (value: string | undefined, max: number) => value?.slice(0, max) || undefined;

/** Keep only the academic fields that CATlas shows. No page HTML, cookie, key or account detail is included. */
export function toCompanionEvents(events: CanonicalEvent[]): CompanionEvent[] {
  const unique = new Map(events.map(event => [event.sourceEventId, event]));
  return [...unique.values()].slice(0, 400).map(event => ({
    sourceEventId: event.sourceEventId, kind: event.kind, title: event.title.trim().slice(0, 300) || event.courseCode,
    courseCode: event.courseCode.slice(0, 24), courseTitle: cut(event.courseTitle, 300), faculty: cut(event.faculty, 200),
    submissionUrl: event.submissionUrl, classId: event.classId.slice(0, 160), slot: cut(event.slot, 60),
    portalCourse: event.portalCourse && {key: event.portalCourse.key, title: event.portalCourse.title.trim().slice(0, 300) || event.courseCode,
      teachers: event.portalCourse.teachers.slice(0, 10).map(name => name.slice(0, 200))},
    matchedBy: event.matchedBy, reviewReason: event.reviewReason,
    semesterVerification: event.semesterVerification, semesterId: event.semesterId, calendarDate: event.calendarDate,
    examSession: cut(event.examSession, 60), startsOn: event.startsOn, startsAt: event.startsAt, endsAt: event.endsAt,
    reportingAt: event.reportingAt, dueAt: event.dueAt, venue: cut(event.venue, 80), seatLocation: cut(event.seatLocation, 80),
    seatNo: cut(event.seatNo, 40), status: event.status === 'completed' || event.status === 'cancelled' ? event.status : 'scheduled',
    completionVerified: event.completionVerified, cancellationReason: cut(event.cancellationReason, 300),
  }));
}
