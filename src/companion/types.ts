import type {AcademicCalendarEntry, AcademicCalendarGroup, CanonicalEvent} from '../domain/types.js';
import type {TimetableRegistration} from '../connectors/types.js';
import type {AcademicSource} from '../connectors/syncResult.js';

export type {AcademicSource};

/** Fields the phone bookmark may send for an event. Everything else is derived by the server. */
export type CompanionEvent = Pick<CanonicalEvent,
  'sourceEventId' | 'kind' | 'title' | 'courseCode' | 'courseTitle' | 'faculty' | 'submissionUrl' | 'classId' | 'slot' |
  'semesterVerification' | 'calendarDate' | 'semesterId' | 'examSession' | 'startsOn' | 'startsAt' | 'endsAt' |
  'reportingAt' | 'dueAt' | 'venue' | 'seatLocation' | 'seatNo' | 'status' | 'completionVerified' | 'cancellationReason' |
  'portalCourse' | 'matchedBy' | 'reviewReason'>;

export interface CompanionCalendar {
  groupId: string;
  groups: AcademicCalendarGroup[];
  byGroup: Record<string, AcademicCalendarEntry[]>;
}

export interface CompanionUpload {
  v: 1;
  source: AcademicSource;
  host: string;
  partial: boolean;
  note?: string;
  semesterId?: string;
  semesters?: Array<{id: string; label: string}>;
  registrations?: TimetableRegistration[];
  calendar?: CompanionCalendar;
  events: CompanionEvent[];
}

/** What the server remembers about the last upload from each portal. */
export interface CompanionSourceState {
  syncedAt: string;
  host: string;
  partial: boolean;
  itemsDetected: number;
  note?: string;
  semesterId?: string;
  semesters?: Array<{id: string; label: string}>;
  registrations?: TimetableRegistration[];
  calendar?: CompanionCalendar;
  calendarAt?: string;
}
export type CompanionState = Partial<Record<AcademicSource, CompanionSourceState>>;

export interface CompanionDevice {id: string; label: string; createdAt: string; lastSeenAt: string}
