import type {TimetableRegistration, VerifiedTimetable} from '../connectors/types.js';
import {combineClasses, courseCandidates, matchTeacherPages, normalizeFaculty} from '../connectors/moodle/matchCourses.js';
import type {CanonicalEvent, PortalCourse, ReviewReason} from './types.js';

/** What the student taught CATlas about one portal course and its teacher. */
export interface CourseRule {
  id: string;
  key: string;
  title: string;
  teachers: string[];
  decision: 'trust' | 'ignore';
  /** VTOP classes that a trusted course belongs to. */
  classIds?: string[];
  createdAt: string;
}
export const RULE_LIMIT = 200;

/** One portal course waiting in the review tray. */
export interface ReviewCourse {
  id: string;
  key: string;
  source: 'lms' | 'vitol';
  title: string;
  teachers: string[];
  reason: ReviewReason;
  suggestedClassIds: string[];
  items: Array<{id: string; title: string; dueAt?: string; date?: string; url?: string}>;
}

export function portalCourseOf(event: CanonicalEvent): PortalCourse | undefined {
  if (event.portalCourse) return event.portalCourse;
  // Records saved before portalCourse existed still carry the course number and host.
  const id = /^COURSE-(\d+)$/.exec(event.classId)?.[1];
  const host = /^(?:lms|vitol):([a-z0-9]+\.vit\.ac\.in):/.exec(event.sourceEventId)?.[1];
  return id && host ? {key: `${host}/${id}`, title: event.courseTitle ?? event.courseCode, teachers: []} : undefined;
}

const teacherPrint = (teachers: string[]) => teachers.map(normalizeFaculty).sort().join('|');
/** One portal course can be shared by several teachers, so a course is always known together with its teachers. */
const courseId = (course: PortalCourse) => `${course.key}#${teacherPrint(course.teachers)}`;
/** A rule covers one course and teacher. A new teacher asks again; a course page that could not be read does not. */
export function ruleFor(course: PortalCourse, rules: CourseRule[]) {
  const sameCourse = rules.filter(rule => rule.key === course.key);
  return sameCourse.find(rule => teacherPrint(rule.teachers) === teacherPrint(course.teachers)) ??
    (course.teachers.length ? undefined : sameCourse.at(-1));
}

/** Finished work needs no decision. */
function isOver(event: CanonicalEvent, now: number) {
  const day = event.startsOn ?? event.calendarDate;
  const end = event.dueAt ? Date.parse(event.dueAt) : day ? Date.parse(`${day}T23:59:59+05:30`) : Infinity;
  return event.status === 'completed' || event.status === 'cancelled' || end < now;
}

/**
 * Decides, each time records are read, which LMS and VITOL items belong to the student's VTOP timetable.
 * Nothing here is stored, so a new rule, an undone rule or a new timetable takes effect at once.
 */
export function settlePortalWork(events: CanonicalEvent[], rules: CourseRule[], timetable?: VerifiedTimetable, now = Date.now()) {
  const shown: CanonicalEvent[] = [], waiting: Array<{event: CanonicalEvent; course: PortalCourse | undefined; reason: ReviewReason}> = [];
  const registrations = timetable?.registrations ?? [];
  const byClass = new Map(registrations.map(row => [row.classId, row]));

  // Items read before the first VTOP sync. A course shared by several teachers needs evidence for the item itself.
  const courses = [...new Map(events.filter(event => event.semesterVerification !== 'verified' && event.portalCourse?.teachers.length === 1)
    .map(event => [courseId(event.portalCourse!), event.portalCourse!])).values()];
  const matches = matchTeacherPages(courses.map((course, id) => ({id, fullname: course.title, shortname: '', teachers: course.teachers[0]})), registrations, timetable?.semesterLabel);
  const matched = new Map(courses.map((course, id) => [courseId(course), matches.get(id)]));

  const teachersOf = new Map<string, Set<string>>();
  for (const {portalCourse: course} of events) if (course) teachersOf.set(course.key, (teachersOf.get(course.key) ?? new Set()).add(teacherPrint(course.teachers)));

  for (const event of events) {
    if (event.origin !== 'lms' && event.origin !== 'vitol') { shown.push(event); continue; }
    const course = portalCourseOf(event);
    const hold = (reason: ReviewReason) => {
      // Another teacher's files on a shared course are normal. Only an assignment is worth a question then.
      const shared = !!course && (course.teachers.length > 1 || (teachersOf.get(course.key)?.size ?? 0) > 1);
      if (isOver(event, now) || (event.kind === 'material' && reason === 'teacher_differs' && shared)) return;
      waiting.push({event, course, reason});
    };
    const place = (row: Partial<TimetableRegistration>, matchedBy: CanonicalEvent['matchedBy']) => shown.push({...event, ...row,
      semesterId: timetable!.semesterId, semesterVerification: 'verified', matchedBy, reviewReason: undefined});
    const rule = course && ruleFor(course, rules);
    if (rule?.decision === 'ignore') continue;
    const taught = rule?.classIds?.flatMap(id => byClass.get(id) ?? []) ?? [];
    if (rule?.classIds?.length && taught.length === rule.classIds.length) { place(combineClasses(taught), 'learned'); continue; }
    if (event.semesterVerification === 'verified') {
      const rows = event.classId.split(' / ').map(id => byClass.get(id));
      if (timetable && event.semesterId && event.semesterId !== timetable.semesterId) continue; // Another semester's work.
      if (!timetable) shown.push(event);
      else if (rows.some(row => row?.courseCode !== event.courseCode)) hold('not_in_timetable');
      else if (event.faculty && rows.some(row => row!.faculty && row!.faculty !== event.faculty)) hold('teacher_differs');
      else shown.push(event);
      continue;
    }
    if (!timetable) { hold('no_timetable'); continue; }
    const fresh = course && course.teachers.length === 1 ? matched.get(courseId(course)) : undefined;
    if (fresh) place(fresh, 'teacher');
    else hold(!event.reviewReason || event.reviewReason === 'no_timetable' ? 'unchecked' : event.reviewReason);
  }

  const review = new Map<string, ReviewCourse>();
  for (const {event, course, reason} of waiting) {
    if (!course) continue;
    const id = courseId(course);
    const entry = review.get(id) ?? {id, key: course.key, source: event.origin as 'lms' | 'vitol', title: course.title, teachers: course.teachers, reason, items: [],
      suggestedClassIds: courseCandidates({id: 0, fullname: course.title, shortname: ''}, registrations).map(row => row.classId)};
    // A few names are enough to recognise a course.
    if (event.kind !== 'material' || entry.items.length < 5) entry.items.push({id: event.id, title: event.title, dueAt: event.dueAt, date: event.startsOn ?? event.calendarDate, url: event.submissionUrl});
    review.set(id, entry);
  }
  return {shown, review: [...review.values()]};
}
