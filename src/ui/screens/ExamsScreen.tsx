import React, {useState} from 'react';
import {getExamTiming, isRecentPastExam, isVisibleOfficialExam} from '../../domain/examVisibility.js';
import {Button} from '../components/Button.js';
import {StatusBadge} from '../components/Badge.js';
import {Go} from '../components/Go.js';
import {daysAway} from '../components/StopList.js';
import {StudyProgress} from '../components/StudyList.js';
import {useApp} from '../context/AppContext.js';
import {clock, examName, isPastExam} from '../courses.js';
import type {CanonicalEvent} from '../types.js';

const ORDER = ['CAT 1', 'CAT 2', 'CAT', 'Lab FAT', 'FAT'];
export const examGroup = (event: CanonicalEvent) => ORDER.includes(examName(event)) ? examName(event) : /\blab\b/i.test(event.title) ? 'Lab' : 'Other';
const dateText = (day?: string, options: Intl.DateTimeFormatOptions = {weekday: 'short', day: 'numeric', month: 'short'}) =>
  day ? new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {...options, timeZone: 'Asia/Kolkata'}) : 'Date not published';
const bySchedule = (a: CanonicalEvent, b: CanonicalEvent) => `${a.startsOn} ${a.startsAt || ''}`.localeCompare(`${b.startsOn} ${b.startsAt || ''}`);

export function ExamTable({exams, past = false, oneCourse = false}: {exams: CanonicalEvent[]; past?: boolean; /** On a course page every row has the same course, so each row names its exam. */ oneCourse?: boolean}) {
  return <table className="table exams">
    <thead><tr><th scope="col">Date</th><th scope="col">{oneCourse ? 'Exam' : 'Course'}</th><th scope="col">Room and seat</th><th scope="col">{past ? 'Status' : 'Revision'}</th></tr></thead>
    <tbody>{exams.map(exam => {
      const timing = getExamTiming(exam);
      return <tr key={exam.id} data-event-id={exam.id}>
        <td className="num"><strong className="font-semibold">{dateText(exam.startsOn)}</strong>
          <p className="small muted">{exam.startsAt ? `${clock(exam.startsAt)}${exam.endsAt ? ` to ${clock(exam.endsAt)}` : ''}` : 'Time not published'}</p></td>
        <td><Go className="row-title" to="exam-detail" params={{eventId: exam.id}}>{oneCourse ? examName(exam) : exam.courseTitle || exam.title}</Go>
          <p className="small muted">{exam.courseCode}{!past && exam.startsOn ? `, ${daysAway(exam.startsOn).toLowerCase()}` : ''}</p></td>
        <td>{exam.venue ? <>{exam.venue}<p className="small muted">{exam.seatNo ? `Seat ${exam.seatNo}` : 'Seat not published'}</p></> : <span className="muted">Not published</span>}</td>
        <td>{exam.status === 'cancelled' ? <StatusBadge status="cancelled"/> : past ? <StatusBadge status="completed"/> : <div className="grid gap-1.5" style={{minWidth: 110}}>
          {timing === 'active' ? <span className="tag" data-tone="info">Under way</span> : exam.status === 'moved' ? <StatusBadge status="rescheduled"/> : exam.status === 'unconfirmed_missing' ? <span className="tag" data-tone="warn">Missing from VTOP</span> : null}
          <StudyProgress exam={exam} bar/>
        </div>}</td>
      </tr>;
    })}</tbody>
  </table>;
}

export function ExamsScreen({onOpenVtop}: {onOpenVtop?: () => void} = {}) {
  const {events, sourceReports, isOffline, syncJob} = useApp();
  const [allPast, setAllPast] = useState(false);
  const [group, setGroup] = useState('All');
  const exams = events.filter(event => event.origin === 'vtop' && isVisibleOfficialExam(event));
  const upcoming = exams.filter(exam => !isPastExam(exam)).sort(bySchedule);
  const past = exams.filter(exam => isPastExam(exam)).sort(bySchedule).reverse();
  const groups = [...new Set([...ORDER, 'Lab', 'Other'])].filter(name => past.some(exam => examGroup(exam) === name));
  const shownPast = !allPast ? past.filter(exam => isRecentPastExam(exam)) : past.filter(exam => group === 'All' || examGroup(exam) === group);
  const vtop = sourceReports.vtop, signedOut = vtop?.status === 'auth_required' || vtop?.status === 'unconfigured';
  const names = [...new Set(upcoming.map(examGroup))];
  return <div className="page">
    <header className="page-head"><div><h1>Exams</h1><p>Dates, rooms and seats as VTOP publishes them.</p></div></header>
    <section aria-label="Upcoming exams" className="stack">
      {names.map(name => <div key={name} className="section"><h2>{name}</h2><ExamTable exams={upcoming.filter(exam => examGroup(exam) === name)}/></div>)}
      {!upcoming.length && <div className="empty">
        <p>{signedOut
          ? isOffline ? 'Go online to check for new exams.' : vtop?.lastSuccessfulSyncAt ? 'No upcoming exams in your saved schedule. Sign in to VTOP to check for new ones.' : 'Sign in to VTOP to see your exams, rooms and seats.'
          : vtop?.lastErrorMessage || (vtop?.status === 'live_synced' ? 'VTOP has not published any upcoming exams.' : 'Sync VTOP to check for upcoming exams.')}</p>
        {signedOut && !isOffline && onOpenVtop && !syncJob && <Button onClick={onOpenVtop}>Sign in to VTOP</Button>}
      </div>}
    </section>
    {past.length > 0 && <section aria-label="Past exams" className="section">
      <div className="section-head"><h2>Past exams</h2>
        <button type="button" className="link small" onClick={() => { setAllPast(!allPast); setGroup('All'); }}>{allPast ? 'Show the past month' : `Show all ${past.length}`}</button></div>
      {allPast && groups.length > 1 && <div className="filters" role="group" aria-label="Filter past exams">{['All', ...groups].map(name =>
        <button key={name} type="button" aria-pressed={group === name} onClick={() => setGroup(name)}>{name}</button>)}</div>}
      {shownPast.length ? <ExamTable exams={shownPast} past/> : <p className="muted">No exams in the past month.</p>}
    </section>}
  </div>;
}
