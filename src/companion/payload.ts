import {MOODLE_HOSTS} from '../connectors/moodle/hosts.js';
import type {AcademicCalendarEntry, CanonicalEvent, EventKind, PortalCourse, ReviewReason} from '../domain/types.js';
import {MATERIAL_TYPES} from '../connectors/moodle/materialTypes.js';
import {computeMaterialHash} from '../domain/crypto.js';
import type {AcademicSource, CompanionCalendar, CompanionEvent, CompanionUpload} from './types.js';

/**
 * Strict intake for data read by the browser extension.
 * The upload is untrusted: unknown fields are dropped, every kept field is type, length and format checked,
 * and links may only point at the portal that they came from.
 */
export class UploadError extends Error {}

const LIMITS = {events: 400, registrations: 60, semesters: 80, groups: 24, entriesPerGroup: 400};
const hosts: Record<AcademicSource, readonly string[]> = {
  vtop: ['vtopcc.vit.ac.in'],
  lms: [MOODLE_HOSTS.lms],
  vitol: [MOODLE_HOSTS.vitol, MOODLE_HOSTS.vitolcc1, MOODLE_HOSTS.vitolcc2],
};
const kinds: Record<AcademicSource, readonly EventKind[]> = {vtop: ['cat', 'fat', 'exam'], lms: ['da', 'material'], vitol: ['quiz']};

const SEMESTER = /^CH\d{8,12}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const GROUP = /^[A-Z0-9_-]{1,24}$/i;

type Raw = Record<string, unknown>;
const bad = (field: string): never => { throw new UploadError(`Invalid ${field}.`); };
const record = (value: unknown, field: string): Raw =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Raw : bad(field);
const list = (value: unknown, field: string, max: number): unknown[] =>
  Array.isArray(value) && value.length <= max ? value : bad(field);

/** Control and bidirectional override characters can disguise text on screen. */
export const cleanText = (value: string) =>
  value.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim();

function text(row: Raw, field: string, max: number, pattern?: RegExp): string | undefined {
  const value = row[field];
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > max) return bad(field);
  const clean = cleanText(value);
  if (pattern && !pattern.test(clean)) return bad(field);
  return clean || undefined;
}
const required = (row: Raw, field: string, max: number, pattern?: RegExp) => text(row, field, max, pattern) ?? bad(field);
function day(row: Raw, field: string) {
  const value = text(row, field, 10, DATE);
  if (value && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) !== value) return bad(field);
  return value;
}
function safeDay(row: Raw, field: string) {
  try { return day(row, field); } catch { return bad(field); }
}
function instant(row: Raw, field: string) {
  const value = text(row, field, 30);
  if (!value) return undefined;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : bad(field);
}
function activityUrl(row: Raw, host: string, source: AcademicSource, kind: EventKind) {
  const value = text(row, 'submissionUrl', 300);
  if (!value) return undefined;
  if (source === 'vtop') return bad('submissionUrl');
  let url: URL;
  try { url = new URL(value); } catch { return bad('submissionUrl'); }
  const id = url.searchParams.get('id') ?? '';
  const types: readonly string[] = kind === 'material' ? MATERIAL_TYPES : [source === 'lms' ? 'assign' : 'quiz'];
  const path = url.pathname;
  if (url.origin !== `https://${host}` || url.username || url.password || !types.some(type => path === `/mod/${type}/view.php`) || !/^[1-9]\d{0,11}$/.test(id)) return bad('submissionUrl');
  return `${url.origin}${path}?id=${id}`;
}

const REASONS: readonly unknown[] = ['no_timetable', 'not_in_timetable', 'teacher_missing', 'teacher_differs', 'unchecked'] satisfies ReviewReason[];
function readPortalCourse(value: unknown, host: string): PortalCourse | undefined {
  if (value === undefined || value === null) return undefined;
  const row = record(value, 'portalCourse');
  const key = required(row, 'key', 60);
  if (!key.startsWith(host + '/') || !/^[1-9]\d{0,11}$/.test(key.slice(host.length + 1))) bad('portalCourse key');
  const teachers = list(row.teachers, 'teachers', 10).map(name => required({name}, 'name', 200));
  return {key, title: required(row, 'title', 300), teachers};
}

function readEvent(value: unknown, source: AcademicSource, host: string): CompanionEvent {
  const row = record(value, 'event');
  const sourceEventId = required(row, 'sourceEventId', 200);
  if (!sourceEventId.startsWith(source === 'vtop' ? 'vtop:' : `${source}:${host}:`)) bad('sourceEventId');
  const kind = row.kind as EventKind;
  if (!kinds[source].includes(kind)) bad('kind');
  const status = row.status;
  if (status !== 'scheduled' && status !== 'completed' && status !== 'cancelled') return bad('status');
  return {
    sourceEventId, kind, status,
    title: required(row, 'title', 300),
    courseCode: required(row, 'courseCode', 24, /^[A-Z0-9-]+$/i).toUpperCase(),
    classId: required(row, 'classId', 160),
    courseTitle: text(row, 'courseTitle', 300),
    faculty: text(row, 'faculty', 200),
    slot: text(row, 'slot', 60),
    submissionUrl: activityUrl(row, host, source, kind),
    semesterId: text(row, 'semesterId', 16, SEMESTER),
    semesterVerification: row.semesterVerification === 'verified' ? 'verified' : source === 'vtop' ? undefined : 'unverified',
    ...(source === 'vtop' ? {} : {
      portalCourse: readPortalCourse(row.portalCourse, host),
      matchedBy: row.matchedBy === 'term' ? 'term' as const : row.matchedBy === 'teacher' ? 'teacher' as const : undefined,
      reviewReason: REASONS.includes(row.reviewReason) ? row.reviewReason as ReviewReason : undefined,
    }),
    examSession: text(row, 'examSession', 60),
    startsOn: safeDay(row, 'startsOn'), calendarDate: safeDay(row, 'calendarDate'),
    startsAt: text(row, 'startsAt', 5, TIME), endsAt: text(row, 'endsAt', 5, TIME), reportingAt: text(row, 'reportingAt', 5, TIME),
    dueAt: instant(row, 'dueAt'),
    venue: text(row, 'venue', 80), seatLocation: text(row, 'seatLocation', 80), seatNo: text(row, 'seatNo', 40),
    completionVerified: typeof row.completionVerified === 'boolean' ? row.completionVerified : undefined,
    cancellationReason: status === 'cancelled' ? text(row, 'cancellationReason', 300) : undefined,
  };
}

function readCalendar(value: unknown): CompanionCalendar {
  const row = record(value, 'calendar');
  const groups = list(row.groups, 'calendar groups', LIMITS.groups).map(item => {
    const group = record(item, 'calendar group');
    return {id: required(group, 'id', 24, GROUP), label: required(group, 'label', 80)};
  });
  // A Map and fromEntries keep keys such as __proto__ from reaching an object prototype.
  const byGroup = new Map<string, AcademicCalendarEntry[]>();
  for (const [groupId, entries] of Object.entries(record(row.byGroup, 'calendar entries'))) {
    if (!GROUP.test(groupId) || byGroup.size >= LIMITS.groups) bad('calendar group');
    byGroup.set(groupId, list(entries, 'calendar entries', LIMITS.entriesPerGroup).map(item => {
      const entry = record(item, 'calendar entry');
      const type = entry.type;
      if (type !== 'instructional' && type !== 'holiday' && type !== 'no_instructional' && type !== 'exam' && type !== 'other') return bad('calendar type');
      return {
        type, id: required(entry, 'id', 300), date: safeDay(entry, 'date') ?? bad('date'), title: required(entry, 'title', 300),
        detail: text(entry, 'detail', 500), category: required(entry, 'category', 120),
        color: text(entry, 'color', 40, /^[#a-z0-9(),.% -]+$/i),
        semesterId: required(entry, 'semesterId', 16, SEMESTER), classGroupId: text(entry, 'classGroupId', 24, GROUP),
      };
    }));
  }
  return {groupId: required(row, 'groupId', 24, GROUP), groups, byGroup: Object.fromEntries(byGroup)};
}

export function readUpload(value: unknown): CompanionUpload {
  const row = record(value, 'upload');
  if (row.v !== 1) bad('version');
  const source = row.source as AcademicSource;
  if (source !== 'vtop' && source !== 'lms' && source !== 'vitol') bad('source');
  const host = required(row, 'host', 40);
  if (!hosts[source].includes(host)) bad('host');
  if (typeof row.partial !== 'boolean') bad('partial');
  const events = list(row.events, 'events', LIMITS.events).map(item => readEvent(item, source, host));
  if (new Set(events.map(event => event.sourceEventId)).size !== events.length) bad('events: repeated identity');
  const upload: CompanionUpload = {
    v: 1, source, host, partial: row.partial as boolean, events,
    note: text(row, 'note', 500), semesterId: text(row, 'semesterId', 16, SEMESTER),
  };
  if (source === 'vtop') {
    upload.semesters = list(row.semesters ?? [], 'semesters', LIMITS.semesters).map(item => {
      const semester = record(item, 'semester');
      return {id: required(semester, 'id', 16, SEMESTER), label: required(semester, 'label', 120)};
    });
    upload.registrations = list(row.registrations ?? [], 'registrations', LIMITS.registrations).map(item => {
      const registration = record(item, 'registration');
      return {
        courseCode: required(registration, 'courseCode', 24, /^[A-Z0-9-]+$/i), classId: required(registration, 'classId', 24, /^CH\d+$/),
        courseTitle: text(registration, 'courseTitle', 300), faculty: text(registration, 'faculty', 200), slot: text(registration, 'slot', 120),
      };
    });
    if (row.calendar !== undefined && row.calendar !== null) upload.calendar = readCalendar(row.calendar);
  }
  return upload;
}

/** Ownership, provenance, verification time and hashes are always set here, never taken from the upload. */
export function toCanonicalEvents(upload: CompanionUpload, owner: string, now: string): CanonicalEvent[] {
  return upload.events.map(event => ({
    ...event,
    id: crypto.randomUUID(),
    origin: upload.source,
    ownerUserId: owner,
    via: 'companion',
    personalCalendarVerified: upload.source === 'vtop' ? undefined : true,
    provenance: 'official',
    currentVersion: 1,
    materialHash: computeMaterialHash(event),
    timezone: 'Asia/Kolkata',
    lastVerifiedAt: now,
    createdAt: now,
  }));
}
