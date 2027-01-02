import React, {useMemo, useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {ruleFor, portalCourseOf} from '../../domain/courseLearning.js';
import {Button} from '../components/Button.js';
import {SourceMark} from '../components/Badge.js';
import {Go} from '../components/Go.js';
import {CourseCards, PhoneCourses, PhoneFiles, PhoneTickets, usePhone} from '../components/Phone.js';
import {StopList} from '../components/StopList.js';
import {WeekTimetable} from '../components/WeekTimetable.js';
import {useApp} from '../context/AppContext.js';
import {buildCourses, clock, initials, isPastExam, teacherName} from '../courses.js';
import {safeHref} from '../format.js';
import {upcomingStops} from '../timeline.js';

const useCourses = () => {
  const {timetable, events} = useApp();
  return useMemo(() => buildCourses(timetable, events), [timetable, events]);
};

export function CoursesScreen({onOpenVtop}: {onOpenVtop?: () => void} = {}) {
  const {isOffline, courseRules = [], undoCourseRule} = useApp();
  const courses = useCourses(), phone = usePhone();
  const unknown = [...new Set(courses.flatMap(course => course.unknownSlots))];
  const ignored = courseRules.filter(rule => rule.decision === 'ignore');
  return <div className="page">
    <header className="page-head"><div><h1>Courses</h1></div></header>
    {!courses.length ? <div className="empty">
      <p>Sync VTOP to see your timetable and teachers.</p>
      {onOpenVtop && !isOffline && <Button onClick={onOpenVtop}>Sync VTOP</Button>}
    </div> : <>
      <section className="section" aria-label="This week">
        <WeekTimetable courses={courses}/>
        <p className="faint">{unknown.length ? `No time known for slot ${unknown.join(', ')}. ` : ''}Times follow VIT's slot plan.</p>
      </section>
      <section className="section" aria-label="All courses">{phone ? <PhoneCourses courses={courses}/> : <CourseCards courses={courses}/>}</section>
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

export function CourseDetailScreen() {
  const {selectedCourseCode, materials = [], isLoading, courseRules = [], undoCourseRule, isOffline, sourceReports} = useApp();
  const courses = useCourses(), index = courses.findIndex(item => item.code === selectedCourseCode), course = courses[index];
  const back = <Go className="link justify-self-start only-wide" to="courses"><ArrowLeft size={16} aria-hidden="true"/>All courses</Go>;
  if (!course) return <div className="page">{back}<h1>{isLoading ? 'Loading course…' : 'This course is not on your timetable'}</h1></div>;
  const files = materials.filter(item => item.courseCode === course.code)
    .sort((a, b) => Number(b.sourceEventId.split(':').at(-1)) - Number(a.sourceEventId.split(':').at(-1)));
  const stops = upcomingStops(course.work), exams = course.exams.filter(exam => !isPastExam(exam));
  const trusted = [...new Map(course.work.flatMap(event => {
    const portal = portalCourseOf(event);
    return portal ? [[portal.key, {event, portal, rule: ruleFor(portal, courseRules)}] as const] : [];
  })).values()].filter(({rule}) => rule?.decision === 'trust');
  const pages = (['lms', 'vitol'] as const).flatMap(source => {
    const href = safeHref(sourceReports[source]?.matchedCourses?.find(match => match.courseCode === course.code)?.url);
    return href ? [{source, href}] : [];
  });
  return <div className="page">
    {back}
    <header className="page-head"><div className="course-head"><span className="p-mono only-wide" data-shade={index % 6} aria-hidden="true">{initials(course.title, course.code).slice(0, 3)}</span><div><h1>{course.title}</h1><p>{course.code}{course.teachers.length ? `, taught by ${course.teachers.join(' and ')}` : ''}</p></div></div>
      {pages.length > 0 && <div className="actions">{pages.map(({source, href}) => <a key={source} className="btn" data-variant="outline" data-size="sm" href={href} target="_blank" rel="noopener noreferrer">Open in {source.toUpperCase()}</a>)}</div>}
    </header>
    <div className="split">
      <div className="stack">
        <section className="section" aria-labelledby="course-exams"><h2 id="course-exams">Exams</h2>
          {exams.length ? <PhoneTickets exams={exams} oneCourse/> : <p className="muted">None published.</p>}</section>
        <section className="section" aria-labelledby="course-work"><h2 id="course-work">Deadlines</h2>
          {stops.length ? <StopList stops={stops} oneCourse/> : <p className="muted">Nothing due.</p>}</section>
        {files.length > 0 && <section className="section" aria-labelledby="course-files"><h2 id="course-files">Course material</h2>
          <PhoneFiles files={files}/></section>}
      </div>
      <div className="stack">
        <section className="section" aria-labelledby="course-classes"><h2 id="course-classes">Classes</h2>
          {course.meetings.length ? <ul className="card class-times">{course.meetings.map(meeting => <li key={meeting.day + meeting.code}>
            <b>{meeting.day}</b><span>{clock(meeting.startsAt)} to {clock(meeting.endsAt)}{meeting.lab ? ', lab' : ''}</span><span className="muted">{meeting.venue}</span></li>)}</ul>
            : <p className="muted">Not published.</p>}</section>
        {trusted.length > 0 && <section className="section" aria-labelledby="course-links"><h2 id="course-links">Courses you confirmed</h2>
          <ul className="rows">{trusted.map(({event, portal, rule}) => <li key={portal.key} className="grid gap-1 py-2">
            <SourceMark source={event.origin}/><p>{portal.title}</p>
            <button type="button" className="link small" disabled={isOffline} onClick={() => void undoCourseRule(rule!.id)}>Not my course</button>
          </li>)}</ul></section>}
      </div>
    </div>
  </div>;
}
