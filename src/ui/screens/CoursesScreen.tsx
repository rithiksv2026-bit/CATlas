import React, {useMemo, useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {ruleFor, portalCourseOf} from '../../domain/courseLearning.js';
import {Button} from '../components/Button.js';
import {SourceMark} from '../components/Badge.js';
import {Go} from '../components/Go.js';
import {StopList} from '../components/StopList.js';
import {WeekTimetable} from '../components/WeekTimetable.js';
import {useApp} from '../context/AppContext.js';
import {buildCourses, clock, isPastExam, teacherName, type Course} from '../courses.js';
import {arrivalType} from '../arrivals.js';
import {formatRelativeAge, safeHref} from '../format.js';
import {dayName, upcomingStops} from '../timeline.js';
import {ExamTable} from './ExamsScreen.js';

const useCourses = () => {
  const {timetable, events} = useApp();
  return useMemo(() => buildCourses(timetable, events), [timetable, events]);
};
/** "Mon, Wed 10:45 am" for meetings that share a time. */
function times(course: Course) {
  const byTime = new Map<string, string[]>();
  for (const {day, startsAt} of course.meetings) byTime.set(startsAt, [...byTime.get(startsAt) ?? [], day]);
  return [...byTime].map(([start, days]) => `${days.join(', ')} ${clock(start)}`);
}

export function CoursesScreen({onOpenVtop}: {onOpenVtop?: () => void} = {}) {
  const {isOffline, courseRules = [], undoCourseRule} = useApp();
  const courses = useCourses();
  const unknown = [...new Set(courses.flatMap(course => course.unknownSlots))];
  const ignored = courseRules.filter(rule => rule.decision === 'ignore');
  return <div className="page">
    <header className="page-head"><div><h1>Courses</h1><p>{courses.length ? `${courses.length} courses on your VTOP timetable.` : 'Your timetable comes from VTOP.'}</p></div></header>
    {!courses.length ? <div className="empty">
      <p>Sync VTOP once and your weekly timetable, teachers and rooms appear here. CATlas also uses it to decide which LMS and VITOL work is yours.</p>
      {onOpenVtop && !isOffline && <Button onClick={onOpenVtop}>Sync VTOP</Button>}
    </div> : <>
      <section className="section" aria-label="This week">
        <WeekTimetable courses={courses}/>
        <p className="faint">{unknown.length ? `VTOP lists slot ${unknown.join(', ')} but CATlas does not know its time. ` : ''}Times follow VIT Chennai's slot plan. A class that was moved keeps its old time here.</p>
      </section>
      <section className="section" aria-label="All courses"><table className="table">
        <thead><tr><th scope="col">Course</th><th scope="col">Teacher</th><th scope="col">Classes</th><th scope="col">Next</th></tr></thead>
        <tbody>{courses.map(course => <tr key={course.code}>
          <td><Go className="row-title" to="course-detail" params={{courseCode: course.code}}>{course.title}</Go><p className="small muted">{course.code}</p></td>
          <td>{course.teachers.join(', ') || <span className="muted">Not published</span>}</td>
          <td className="num">{times(course).map(time => <p key={time}>{time}</p>)}<p className="small muted">{course.venues.join(', ')}</p></td>
          <td>{course.next ? <>{course.next.event.title}<p className="small muted">{course.next.verb} {dayName(course.next.day)}</p></> : <span className="muted">Nothing due</span>}</td>
        </tr>)}</tbody>
      </table></section>
    </>}
    {ignored.length > 0 && <section className="section" aria-label="Courses you hid"><details><summary className="font-semibold">Courses you marked as not yours <span className="faint num">{ignored.length}</span></summary>
      <ul className="rows">{ignored.map(rule => <Rule key={rule.id} rule={rule} undo={undoCourseRule} disabled={isOffline}/>)}</ul></details></section>}
  </div>;
}

function Rule({rule, undo, disabled}: {rule: {id: string; title: string; teachers: string[]}; undo: (id: string) => Promise<boolean>; disabled: boolean}) {
  const [saving, setSaving] = useState(false);
  return <li className="flex flex-wrap items-center justify-between gap-3 py-2">
    <div><p>{rule.title}</p><p className="small muted">{rule.teachers.map(teacherName).join(', ')}</p></div>
    <Button size="sm" variant="outline" disabled={disabled || saving} isLoading={saving} onClick={async () => { setSaving(true); await undo(rule.id); setSaving(false); }}>Undo</Button>
  </li>;
}

const MATCHED = {teacher: 'Same teacher as on VTOP', term: 'Same course and term, no teacher named on VITOL', learned: 'You confirmed it'} as const;

export function CourseDetailScreen() {
  const {selectedCourseCode, materials = [], isLoading, courseRules = [], undoCourseRule, isOffline, sourceReports} = useApp();
  const course = useCourses().find(item => item.code === selectedCourseCode);
  const back = <Go className="link justify-self-start" to="courses"><ArrowLeft size={16} aria-hidden="true"/>All courses</Go>;
  if (!course) return <div className="page">{back}<h1>{isLoading ? 'Loading course…' : 'This course is not on your timetable'}</h1></div>;
  const files = materials.filter(item => item.courseCode === course.code)
    .sort((a, b) => Number(b.sourceEventId.split(':').at(-1)) - Number(a.sourceEventId.split(':').at(-1)));
  const stops = upcomingStops(course.work), exams = course.exams.filter(exam => !isPastExam(exam));
  const links = [...new Map(course.work.flatMap(event => {
    const portal = portalCourseOf(event);
    return portal ? [[portal.key, {event, portal, rule: ruleFor(portal, courseRules)}] as const] : [];
  })).values()];
  const pages = (['lms', 'vitol'] as const).flatMap(source => {
    const href = safeHref(sourceReports[source]?.matchedCourses?.find(match => match.courseCode === course.code)?.url);
    return href ? [{source, href}] : [];
  });
  return <div className="page">
    {back}
    <header className="page-head"><div><h1>{course.title}</h1><p className="lead-sub">{course.code}{course.teachers.length ? `, taught by ${course.teachers.join(' and ')}` : ''}</p></div>
      {pages.length > 0 && <div className="actions">{pages.map(({source, href}) => <a key={source} className="btn" data-variant="outline" data-size="sm" href={href} target="_blank" rel="noopener noreferrer">Open in {source.toUpperCase()}</a>)}</div>}
    </header>
    <div className="split">
      <div className="stack">
        <section className="section" aria-labelledby="course-exams"><h2 id="course-exams">Exams</h2>
          {exams.length ? <ExamTable exams={exams} oneCourse/> : <p className="muted">VTOP has not published an upcoming exam for this course.</p>}</section>
        <section className="section" aria-labelledby="course-work"><h2 id="course-work">Deadlines</h2>
          {stops.length ? <StopList stops={stops}/> : <p className="muted">Nothing is due for this course.</p>}</section>
        {files.length > 0 && <section className="section" aria-labelledby="course-files"><div className="section-head"><h2 id="course-files">Course material</h2><span className="faint">Newest first</span></div>
          <ul className="rows">{files.map(item => <li key={item.id} className="row" data-event-id={item.id}>
            <span className="row-time">{arrivalType(item)}</span>
            {safeHref(item.submissionUrl) ? <a className="row-title" href={safeHref(item.submissionUrl)} target="_blank" rel="noopener noreferrer">{item.title}</a> : <span className="row-title">{item.title}</span>}
            {item.arrivedAt && <span className="small muted">Added {formatRelativeAge(Date.parse(item.arrivedAt))}</span>}
          </li>)}</ul></section>}
      </div>
      <div className="stack">
        <section className="section" aria-labelledby="course-classes"><h2 id="course-classes">Classes</h2>
          {course.meetings.length ? <ul className="rows">{course.meetings.map(meeting => <li key={meeting.day + meeting.code} className="flex justify-between gap-3 py-1.5 num">
            <span>{meeting.day} {clock(meeting.startsAt)}{meeting.lab ? ' lab' : ''}</span><span className="muted">{meeting.venue}</span></li>)}</ul>
            : <p className="muted">VTOP has not published class times for this course.</p>}</section>
        {links.length > 0 && <section className="section" aria-labelledby="course-links"><h2 id="course-links">Linked portal courses</h2>
          <ul className="rows">{links.map(({event, portal, rule}) => <li key={portal.key} className="grid gap-1 py-2">
            <SourceMark source={event.origin}/><p>{portal.title}</p>
            <p className="small muted">{event.matchedBy ? MATCHED[event.matchedBy] : 'Confirmed when it was read'}</p>
            {rule?.decision === 'trust' && <button type="button" className="link small" disabled={isOffline} onClick={() => void undoCourseRule(rule.id)}>Undo this match</button>}
          </li>)}</ul></section>}
      </div>
    </div>
  </div>;
}
