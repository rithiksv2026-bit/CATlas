import {getExamTiming} from '../domain/examVisibility.js';
import {classMeetings, DAYS, type ClassMeeting} from '../domain/vitSlots.js';
import {upcomingStops, type Stop} from './timeline.js';
import type {VerifiedTimetable} from '../connectors/types.js';
import type {CanonicalEvent} from './types.js';

/** Everything CATlas knows about one course on the VTOP timetable. */
export interface Course {
  code: string;
  title: string;
  teachers: string[];
  classIds: string[];
  venues: string[];
  meetings: Array<ClassMeeting & {venue?: string}>;
  /** Slots that VTOP lists but whose times CATlas does not know. */
  unknownSlots: string[];
  exams: CanonicalEvent[];
  work: CanonicalEvent[];
  next?: Stop;
}
/** VTOP publishes "A1+TA1 - AB1 205": the slots, then the room. */
const roomOf = (slot?: string) => slot?.split(/\s+-\s+/).slice(1).join(' - ').trim() || undefined;
/** VTOP writes teachers as "NAME - SCHOOL" in capitals. */
export function teacherName(faculty?: string) {
  const name = faculty?.split(/\s+-\s+/).find(part => /[a-z]{2}/i.test(part) && !/^\d+$/.test(part)) ?? faculty ?? '';
  return name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s.'-])([a-z])/g, (_, lead: string, letter: string) => lead + letter.toUpperCase()) : name;
}
export function buildCourses(timetable: VerifiedTimetable | undefined, events: CanonicalEvent[], now = Date.now()): Course[] {
  const courses = new Map<string, Course>();
  for (const row of timetable?.registrations ?? []) {
    const course = courses.get(row.courseCode) ?? {code: row.courseCode, title: row.courseTitle || row.courseCode, teachers: [], classIds: [], venues: [], meetings: [], unknownSlots: [], exams: [], work: []};
    const {meetings, unknown} = classMeetings(row.slot), venue = roomOf(row.slot), teacher = teacherName(row.faculty);
    course.classIds.push(row.classId);
    course.meetings.push(...meetings.map(meeting => ({...meeting, venue})));
    course.unknownSlots.push(...unknown);
    if (teacher && !course.teachers.includes(teacher)) course.teachers.push(teacher);
    if (venue && !course.venues.includes(venue)) course.venues.push(venue);
    courses.set(row.courseCode, course);
  }
  for (const event of events) {
    const course = courses.get(event.courseCode);
    if (event.origin === 'vtop') course?.exams.push(event);
    else if (event.origin === 'lms' || event.origin === 'vitol') course?.work.push(event);
  }
  for (const course of courses.values()) {
    course.meetings.sort((a, b) => DAYS.indexOf(a.day) - DAYS.indexOf(b.day) || a.startsAt.localeCompare(b.startsAt));
    course.exams.sort((a, b) => `${a.startsOn} ${a.startsAt ?? ''}`.localeCompare(`${b.startsOn} ${b.startsAt ?? ''}`));
    course.next = upcomingStops([...course.exams, ...course.work], now)[0];
  }
  return [...courses.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** "Probability and Statistics" becomes "PS". Used where a full name does not fit; the full name is always in the label. */
export function initials(title?: string, code = '') {
  const words = (title ?? '').replace(/\([^)]*\)/g, ' ').split(/[^A-Za-z0-9]+/).filter(word => word && !/^(?:and|of|the|for|to|in|with|lab|laboratory|theory|i|ii|iii|iv)$/i.test(word));
  if (words.length > 1) return words.slice(0, 4).map(word => word[0]!.toUpperCase()).join('');
  return words[0] ? words[0].slice(0, 4) : code.slice(0, 7);
}

const isLab = (event: CanonicalEvent) => /\blab\b/i.test(event.title);
/** "CAT 1", "CAT 2", "FAT" or the published title. */
export function examName(event: CanonicalEvent) {
  const cat = /\bcat\s*[-–]?\s*(1|2|i{1,2})\b/i.exec(event.title)?.[1];
  if (cat) return /^(?:1|i)$/i.test(cat) ? 'CAT 1' : 'CAT 2';
  if (event.kind === 'fat' || /\bfat\b/i.test(event.title)) return isLab(event) ? 'Lab FAT' : 'FAT';
  return event.kind === 'cat' ? 'CAT' : event.title;
}
export function isPastExam(event: CanonicalEvent, now = new Date()) {
  const timing = getExamTiming(event, now);
  return timing === 'past' || timing === 'completed';
}
/** "09:30" becomes "9:30 am". */
export function clock(time?: string) {
  const parts = /^(\d{2}):(\d{2})$/.exec(time ?? '');
  if (!parts) return time;
  const hour = Number(parts[1]);
  return `${hour % 12 || 12}:${parts[2]} ${hour < 12 ? 'am' : 'pm'}`;
}
