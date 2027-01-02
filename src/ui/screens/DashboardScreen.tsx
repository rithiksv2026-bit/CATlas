import React, {useMemo, useRef} from 'react';
import eye from '../assets/cat-eye.webp';
import {TeacherPosts} from '../components/Arrivals.js';
import {Button} from '../components/Button.js';
import {PushOffer} from '../components/ExamPushSettings.js';
import {Go} from '../components/Go.js';
import {HomeAhead} from '../components/HomeAhead.js';
import {PhoneCourses, PhoneHero, PhoneWeek, usePhone} from '../components/Phone.js';
import {Runway} from '../components/Runway.js';
import {StopList} from '../components/StopList.js';
import {StudyProgress} from '../components/StudyList.js';
import {ClassRows, classesOn} from '../components/WeekTimetable.js';
import {SourceMark} from '../components/Badge.js';
import {DAYS, type Day} from '../../domain/vitSlots.js';
import {useApp} from '../context/AppContext.js';
import {buildCourses, clock, examName, type Course} from '../courses.js';
import {formatRelativeAge} from '../format.js';
import {dayName, examDataIsStale, istDay, LINES, upcomingStops, type Stop} from '../timeline.js';
import type {AcademicCalendarEntry, SourceStatusReport} from '../types.js';

function sourceState(report?: SourceStatusReport) {
  if (report?.status === 'auth_required') return 'Signed out, showing saved data';
  if (!report?.isConfigured) return 'Not connected';
  if (!report.lastSuccessfulSyncAt) return 'Connected, not synced yet';
  return `Synced ${formatRelativeAge(Date.parse(report.lastSuccessfulSyncAt))}`;
}

function headline({event, line, verb, day, clock: time}: Stop) {
  const what = line === 'vtop' ? `${examName(event)}${event.courseTitle ? ` for ${event.courseTitle}` : ''}` : event.title;
  return `${what} ${verb} ${dayName(day)}${time ? ` at ${time}` : ''}`;
}

/** The first day with classes in the next two weeks. Holidays and days without classes are skipped. */
function nextClassDay(courses: Course[], calendar: AcademicCalendarEntry[], now = Date.now()) {
  const off = new Set(calendar.filter(entry => entry.type === 'holiday' || entry.type === 'no_instructional').map(entry => entry.date));
  for (let ahead = 0; ahead < 14; ahead++) {
    const day = istDay(now + ahead * 86_400_000), weekday = new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', {weekday: 'short', timeZone: 'UTC'});
    if (!off.has(day) && (DAYS as readonly string[]).includes(weekday) && classesOn(courses, weekday as Day).length) return {day, weekday: weekday as Day, today: ahead === 0};
  }
}

export function DashboardScreen({onOpenVtop}: {onOpenVtop?: () => void} = {}) {
  const {events, sourceReports, navigateTo, isOffline, timetable, review = [], currentUser, academicCalendar = []} = useApp();
  const stops = useMemo(() => upcomingStops(events), [events]);
  const courses = useMemo(() => buildCourses(timetable, events), [timetable, events]);
  const known = useRef<Set<string>>(null);
  known.current ??= new Set(stops.map(stop => stop.event.id));
  const arrived = new Set(stops.map(stop => stop.event.id).filter(id => !known.current!.has(id)));
  const next = stops[0], nextExam = stops.find(stop => stop.line === 'vtop')?.event;
  const connected = LINES.some(id => sourceReports[id]?.isConfigured || sourceReports[id]?.lastSuccessfulSyncAt);
  const classDay = nextClassDay(courses, academicCalendar);
  const phone = usePhone();
  if (phone) return <div className="page p-home">
    <PhoneHero eye={eye} next={next} empty={connected ? 'Nothing is due' : 'Connect your portals to see what is next'}/>
    <div className="p-body">
      {(stops.length > 0 || courses.length > 0) && <PhoneWeek courses={courses} stops={stops}/>}
      {connected && <HomeAhead stops={stops} above={next}/>}
      {connected && !isOffline && <PushOffer/>}
      {review.length > 0 && <div className="notice"><p>Quick check for {review.length === 1 ? '1 course' : `${review.length} courses`}</p><Go className="btn" data-variant="outline" data-size="sm" to="deadlines">Check</Go></div>}
      {connected && <TeacherPosts/>}
      {stops.length > 0 ? stops.length > 1 && <section className="section" aria-labelledby="next-heading"><h2 id="next-heading">Coming up</h2><StopList stops={stops.slice(1)} arrived={arrived} first={4}/></section>
        : !connected && !isOffline && <div className="grid gap-3">
          {onOpenVtop && currentUser?.workspace && <Button size="lg" onClick={onOpenVtop}>Sign in with VTOP</Button>}
          <Button size="lg" variant="outline" onClick={() => navigateTo('sources')}>Other ways to connect</Button>
        </div>}
      {courses.length > 0 && <section className="section" aria-labelledby="courses-heading"><h2 id="courses-heading">Your courses</h2><PhoneCourses courses={courses}/></section>}
    </div>
  </div>;
  return <div className="page">
    <header className="watch ink">
      <img src={eye} alt="" width="2048" height="1152"/>
      <h1 className="lead">{next ? headline(next) : connected ? 'Nothing is due' : 'Connect your portals to see what is next'}</h1>
      {next && <p className="lead-sub">{next.line === 'vtop'
        ? next.event.venue ? `${next.event.venue}${next.event.seatNo ? `, seat ${next.event.seatNo}` : ''}.${next.event.reportingAt ? ` Report by ${clock(next.event.reportingAt)}.` : ''}` : 'VTOP has not published the room yet.'
        : next.event.courseTitle}</p>}
    </header>
    {!isOffline && examDataIsStale(stops, sourceReports.vtop?.lastSuccessfulSyncAt) && <div className="notice" data-tone="warn" role="status">
      <p>Exams last checked {formatRelativeAge(Date.parse(sourceReports.vtop!.lastSuccessfulSyncAt!))}.</p>
      {onOpenVtop && <Button size="sm" variant="outline" onClick={onOpenVtop}>Check VTOP</Button>}
    </div>}
    {review.length > 0 && <div className="notice">
      <p>Quick check for {review.length === 1 ? '1 course' : `${review.length} courses`}</p>
      <Go className="btn" data-variant="outline" data-size="sm" to="deadlines">Check</Go>
    </div>}
    {connected && !isOffline && <PushOffer/>}
    {connected && <HomeAhead stops={stops}/>}
    {connected && <TeacherPosts/>}
    {stops.length > 0 && <Runway stops={stops} arrived={arrived}/>}
    <div className="split">
      <section className="section" aria-labelledby="next-heading">
        <h2 id="next-heading">Next up</h2>
        {stops.length ? <StopList stops={stops} arrived={arrived} first={5}/> : <div className="empty">
          <p>{connected ? 'Nothing coming up.'
            : 'Sign in once and your exams and deadlines appear here.'}</p>
          {!isOffline && <div className="actions">
            {connected ? <Button variant="outline" onClick={() => navigateTo('sources')}>Check connections</Button> : <>
              {/* Everyone else already has this button in the notice above the page. */}
              {onOpenVtop && currentUser?.workspace && sourceReports.vtop?.status !== 'auth_required' && <Button onClick={onOpenVtop}>Sign in with VTOP</Button>}
              <Button variant="outline" onClick={() => navigateTo('sources')}>Other ways to connect</Button>
            </>}
          </div>}
        </div>}
      </section>
      <div className="stack">
        {courses.length > 0 && <section className="section" aria-labelledby="today-heading">
          <div className="section-head"><h2 id="today-heading">Classes {classDay && !classDay.today ? dayName(classDay.day) : 'today'}</h2><Go className="link small" to="courses">Full week</Go></div>
          {classDay ? <ClassRows courses={courses} day={classDay.weekday}/> : <p className="muted">No classes in the next two weeks.</p>}
        </section>}
        {nextExam && <section className="section" aria-labelledby="revise-heading">
          <div className="section-head"><h2 id="revise-heading">Revision</h2><Go className="link small" to="exam-detail" params={{eventId: nextExam.id}}>Open list</Go></div>
          <p>{examName(nextExam)}{nextExam.courseTitle ? `, ${nextExam.courseTitle}` : ''}</p>
          <StudyProgress exam={nextExam} bar/>
        </section>}
        <section className="section only-wide" aria-labelledby="portals-heading">
          <div className="section-head"><h2 id="portals-heading">Portals</h2><Go className="link small" to="sources">Manage</Go></div>
          <ul className="rows">{LINES.map(id => <li key={id} className="flex items-baseline justify-between gap-4 py-1"><SourceMark source={id}/><span className="small muted">{sourceState(sourceReports[id])}</span></li>)}</ul>
        </section>
      </div>
    </div>
  </div>;
}
