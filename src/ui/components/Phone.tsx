import React, {useId, useState, useSyncExternalStore} from 'react';
import {BookOpen, ChevronRight, ClipboardCheck, ClipboardList, FileText, Folder, Link2, ListChecks} from 'lucide-react';
import {DAYS, type Day} from '../../domain/vitSlots.js';
import {arrivalType} from '../arrivals.js';
import {getExamTiming} from '../../domain/examVisibility.js';
import {clock, examName, initials, type Course} from '../courses.js';
import {formatRelativeAge, safeHref} from '../format.js';
import {dayDistance, dayName, istDay, type Line, type Stop} from '../timeline.js';
import type {CanonicalEvent} from '../types.js';
import {StatusBadge} from './Badge.js';
import {StudyProgress} from './StudyList.js';
import {Go} from './Go.js';

/* The phone has its own layouts, not a narrower laptop page. They share data and links with the laptop screens. */

const QUERY = '(max-width: 860px)';
const watch = (changed: () => void) => {
  const media = window.matchMedia?.(QUERY);
  media?.addEventListener('change', changed);
  return () => media?.removeEventListener('change', changed);
};
export const usePhone = () => useSyncExternalStore(watch, () => window.matchMedia?.(QUERY)?.matches === true, () => false);

const DAY = 86_400_000;
const on = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {...options, timeZone: 'Asia/Kolkata'});
const courseOf = ({event}: Stop) => event.courseTitle || (event.courseCode === 'UNKNOWN' ? '' : event.courseCode);
const placeOf = ({event}: Stop) => event.venue ? `${event.venue}${event.seatNo ? `, seat ${event.seatNo}` : ''}` : '';
const nameOf = (stop: Stop) => stop.line === 'vtop' ? examName(stop.event) : stop.event.title;

/** The time left, as a number and its unit. */
export function timeLeft(stop: Stop, now = Date.now()): [string, string] {
  const days = dayDistance(stop.day, now);
  if (days > 0) return [String(days), days === 1 ? 'day' : 'days'];
  if (!stop.clock) return ['', 'Today'];
  const minutes = Math.max(0, Math.floor((stop.at - now) / 60_000));
  if (!minutes) return ['', 'Now'];
  return minutes < 60 ? [String(minutes), 'min'] : [String(Math.floor(minutes / 60)), minutes < 120 ? 'hour' : 'hours'];
}

function StopLink({stop, children, ...props}: {stop: Stop} & React.AnchorHTMLAttributes<HTMLAnchorElement>) {
  const href = safeHref(stop.event.submissionUrl);
  if (stop.line === 'vtop') return <Go to="exam-detail" params={{eventId: stop.event.id}} {...props}>{children}</Go>;
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" {...props}>{children}</a>
    : <Go to={stop.line === 'lms' ? 'assignments' : 'quizzes'} {...props}>{children}</Go>;
}

/** Work in the order it arrives. The time left is the largest thing in each row. */
export function PhoneStops({stops, first = 8, oneCourse = false, arrived}: {stops: Stop[]; first?: number; oneCourse?: boolean; arrived?: Set<string>}) {
  const [all, setAll] = useState(false), ids = useId();
  return <div className="p-stack">
    <ul className="p-list">{(all ? stops : stops.slice(0, first)).map(stop => {
      const [number, unit] = timeLeft(stop), id = `${ids}${stop.event.id}`, opens = stop.line !== 'vtop' && safeHref(stop.event.submissionUrl);
      return <li key={stop.event.id} data-event-id={stop.event.id}>
        <StopLink stop={stop} className="p-item" aria-labelledby={id} aria-describedby={`${id}-course ${id}-when`} data-new={arrived?.has(stop.event.id) || undefined}>
          <span className="p-left" data-line={stop.line}>{number && <b>{number}</b>}<small>{unit}</small></span>
          <span className="p-main"><strong id={id}>{nameOf(stop)}{opens && <span className="sr-only"> opens {stop.line.toUpperCase()}</span>}</strong><span id={`${id}-course`}>{!oneCourse && courseOf(stop)}{placeOf(stop) && <>{!oneCourse && courseOf(stop) ? ', ' : ''}<span className="p-place">{placeOf(stop)}</span></>}</span></span>
          <span className="p-end" id={`${id}-when`}><b>{on(stop.day, {weekday: 'short', day: 'numeric', month: 'short'})}</b><span>{stop.verb === 'opens' ? 'Opens ' : ''}{stop.clock ?? 'All day'}</span></span>
        </StopLink>
      </li>;
    })}</ul>
    {stops.length > first && <button type="button" className="p-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${stops.length}`}</button>}
  </div>;
}

/** Each exam as a hall ticket: the day, then the time, room and seat to walk to. */
export function PhoneTickets({exams, oneCourse = false}: {exams: CanonicalEvent[]; oneCourse?: boolean}) {
  return <ul className="p-tickets">{exams.map(exam => {
    const days = exam.startsOn ? dayDistance(exam.startsOn) : undefined;
    return <li key={exam.id} data-event-id={exam.id}><Go className="p-ticket" to="exam-detail" params={{eventId: exam.id}}>
      <span className="p-date">{exam.startsOn ? <><b>{on(exam.startsOn, {day: 'numeric'})}</b>{on(exam.startsOn, {month: 'short'})}</> : <b>?</b>}</span>
      <span className="p-main"><strong>{oneCourse ? examName(exam) : exam.courseTitle || exam.title}</strong>
        <span>{exam.startsOn ? on(exam.startsOn, {weekday: 'long'}) : 'Date not published'}{days !== undefined && days >= 0 ? `, ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}` : ''}</span>
        {exam.status === 'cancelled' ? <StatusBadge status="cancelled"/> : getExamTiming(exam) === 'active' ? <span className="tag" data-tone="info">Under way</span> : exam.status === 'moved' ? <StatusBadge status="rescheduled"/> : exam.status === 'unconfirmed_missing' ? <span className="tag" data-tone="warn">Missing from VTOP</span> : null}</span>
      <span className="p-stub">
        <span><small>Time</small>{clock(exam.startsAt) ?? <i>Not yet</i>}</span>
        <span><small>Room</small>{exam.venue || <i>Not yet</i>}</span>
        <span><small>Seat</small>{exam.seatNo || <i>Not yet</i>}</span>
        <span className="p-revised only-wide"><StudyProgress exam={exam} bar/></span>
      </span>
    </Go></li>;
  })}</ul>;
}

const LINE_ICON: Record<Line, typeof BookOpen> = {vtop: ClipboardList, lms: ClipboardCheck, vitol: ListChecks};

/** Lists of courses and classes show the code. The full name is long, so it is kept for the course page, the tooltip and screen readers. */
export function CourseCode({course}: {course: Course}) {
  return <span title={course.title}>{course.code}{course.title !== course.code && <span className="sr-only"> {course.title}</span>}</span>;
}

/** One day drawn as a line: classes, exams and deadlines in the order they happen. */
export function PhoneDay({courses, day, stops = []}: {courses: Course[]; day: Day | string; stops?: Stop[]}) {
  const classes = courses.flatMap(course => course.meetings.filter(meeting => meeting.day === day).map(meeting => ({course, meeting})));
  const items = [
    ...classes.map(({course, meeting}) => ({key: course.code + meeting.code, sort: meeting.startsAt, node: <Go className="p-step" to="course-detail" params={{courseCode: course.code}}>
      <time>{clock(meeting.startsAt)}</time><span className="p-node"><BookOpen size={17} aria-hidden="true"/></span>
      <span className="p-main"><strong><CourseCode course={course}/></strong><span>{[meeting.lab ? 'Lab' : '', meeting.venue ?? '', `until ${clock(meeting.endsAt)}`].filter(Boolean).join(', ')}</span></span></Go>})),
    ...stops.map(stop => {
      const Icon = LINE_ICON[stop.line];
      return {key: stop.event.id, sort: stop.clock ? new Date(stop.at).toLocaleTimeString('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit'}) : '00:00', node: <StopLink className="p-step" stop={stop}>
        <time>{stop.clock ?? 'All day'}</time><span className="p-node" data-line={stop.line}><Icon size={17} aria-hidden="true"/></span>
        <span className="p-main"><strong>{nameOf(stop)}</strong><span>{(stop.line === 'vtop' && placeOf(stop)) || courseOf(stop)}</span></span></StopLink>};
    }),
  ].sort((a, b) => a.sort.localeCompare(b.sort));
  return items.length ? <ol className="p-line">{items.map(item => <li key={item.key}>{item.node}</li>)}</ol> : <p className="p-free">Nothing planned</p>;
}

/** The next seven days. A dot for each kind of thing on that day, and the day itself below. */
export function PhoneWeek({courses, stops, now = Date.now()}: {courses: Course[]; stops: Stop[]; now?: number}) {
  const days = Array.from({length: 7}, (_, index) => istDay(now + index * DAY));
  const [picked, setPicked] = useState(days[0]!);
  const weekday = (day: string) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-US', {weekday: 'short', timeZone: 'Asia/Kolkata'});
  return <section aria-label="This week" className="p-stack">
    <div className="p-week" role="group" aria-label="Day">{days.map(day => {
      const lines = [...new Set(stops.filter(stop => stop.day === day).map(stop => stop.line))];
      return <button key={day} type="button" aria-pressed={picked === day} aria-label={on(day, {weekday: 'long', day: 'numeric', month: 'long'})} onClick={() => setPicked(day)}>
        <small>{weekday(day).slice(0, 3)}</small><b>{Number(day.slice(8))}</b><span>{lines.map(line => <i key={line} data-line={line}/>)}</span>
      </button>;
    })}</div>
    <PhoneDay key={picked} courses={courses} day={weekday(picked)} stops={stops.filter(stop => stop.day === picked)}/>
  </section>;
}

export function PhoneTimetable({courses, today}: {courses: Course[]; today: string}) {
  const [day, setDay] = useState<Day>((DAYS as readonly string[]).includes(today) ? today as Day : 'Mon');
  return <div className="p-stack">
    <div className="p-tabs" role="group" aria-label="Day">{DAYS.map(name => <button key={name} type="button" aria-pressed={day === name} onClick={() => setDay(name)}>{name}</button>)}</div>
    <PhoneDay key={day} courses={courses} day={day}/>
  </div>;
}

/** Each course has its own shade of the iris, so it is found by colour before it is read. */
export function PhoneCourses({courses}: {courses: Course[]}) {
  return <ul className="p-list">{courses.map((course, index) => <li key={course.code}><Go className="p-item" to="course-detail" params={{courseCode: course.code}}>
    <span className="p-mono" data-shade={index % 6} aria-hidden="true">{initials(course.title, course.code).slice(0, 3)}</span>
    <span className="p-main"><strong><CourseCode course={course}/></strong><span>{course.teachers.join(', ')}</span></span>
    <ChevronRight className="p-go" size={18} aria-hidden="true"/>
  </Go></li>)}</ul>;
}

/** "Mon, Wed 10:45 am" for meetings that share a time. */
function times(course: Course) {
  const byTime = new Map<string, string[]>();
  for (const {day, startsAt} of course.meetings) byTime.set(startsAt, [...byTime.get(startsAt) ?? [], day]);
  return [...byTime].map(([start, days]) => `${days.join(', ')} ${clock(start)}`);
}

/** The same courses with room to spare: when they meet, and what is next. */
export function CourseCards({courses}: {courses: Course[]}) {
  const ids = useId();
  return <ul className="course-cards">{courses.map((course, index) => <li key={course.code}><Go className="course-card" aria-labelledby={ids + course.code} aria-describedby={`${ids}${course.code}-more`} to="course-detail" params={{courseCode: course.code}}>
    <span className="p-mono" data-shade={index % 6} aria-hidden="true">{initials(course.title, course.code).slice(0, 3)}</span>
    <span className="p-main"><strong id={ids + course.code}><CourseCode course={course}/></strong><span>{course.teachers.join(', ')}</span></span>
    <span className="course-times">{times(course).map(time => <span key={time}>{time}</span>)}</span>
    <span className="course-next" id={`${ids}${course.code}-more`} data-line={course.next?.line}>{course.next ? <><b>{nameOf(course.next)}</b> {course.next.verb} {dayName(course.next.day)}</> : 'Nothing due'}</span>
  </Go></li>)}</ul>;
}

const FILE_ICON: Record<string, typeof FileText> = {Folder, Link: Link2, Book: BookOpen};
export function PhoneFiles({files, first = 6}: {files: CanonicalEvent[]; first?: number}) {
  const [all, setAll] = useState(false);
  return <div className="p-stack"><ul className="p-list">{(all ? files : files.slice(0, first)).map(file => {
    const type = arrivalType(file), Icon = FILE_ICON[type] ?? FileText, href = safeHref(file.submissionUrl);
    const body = <><span className="p-icon"><Icon size={20} aria-hidden="true"/></span>
      <span className="p-main"><strong>{file.title}</strong><span>{type}{file.arrivedAt ? `, added ${formatRelativeAge(Date.parse(file.arrivedAt))}` : ''}</span></span></>;
    return <li key={file.id} data-event-id={file.id}>{href ? <a className="p-item p-file" href={href} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="p-item p-file">{body}</div>}</li>;
  })}</ul>
    {files.length > first && <button type="button" className="p-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${files.length}`}</button>}
  </div>;
}

/** The first thing on Home: how long is left, and for what. */
export function PhoneHero({eye, next, empty}: {eye: string; next?: Stop; empty: string}) {
  const [number, unit] = next ? timeLeft(next) : ['', ''];
  const where = next?.line === 'vtop' ? placeOf(next) : '';
  return <header className="p-hero">
    <img src={eye} alt="" width="2048" height="1152"/>
    {next ? <StopLink stop={next} className="p-hero-text">
      <h1><span className="p-big">{number} {unit}</span> <span className="p-what">{nameOf(next)}</span></h1>
      <p>{courseOf(next)}</p>
      <p>{[`${on(next.day, {weekday: 'long'})}${next.clock ? ` at ${next.clock}` : ''}`, where].filter(Boolean).join(', ')}</p>
    </StopLink> : <div className="p-hero-text"><h1><span className="p-what">{empty}</span></h1></div>}
  </header>;
}
