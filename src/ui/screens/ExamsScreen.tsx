import React, {useState} from 'react';
import {isRecentPastExam, isVisibleOfficialExam} from '../../domain/examVisibility.js';
import {Button} from '../components/Button.js';
import {StatusBadge} from '../components/Badge.js';
import {Go} from '../components/Go.js';
import {PhoneTickets} from '../components/Phone.js';
import {useApp} from '../context/AppContext.js';
import {examName, isPastExam} from '../courses.js';
import {DeadlinesHeader} from './DeadlinesScreen.js';
import type {CanonicalEvent} from '../types.js';

const ORDER = ['CAT 1', 'CAT 2', 'CAT', 'Lab FAT', 'FAT'];
export const examGroup = (event: CanonicalEvent) => ORDER.includes(examName(event)) ? examName(event) : /\blab\b/i.test(event.title) ? 'Lab' : 'Other';
const dateText = (day: string, options: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {...options, timeZone: 'Asia/Kolkata'});
const bySchedule = (a: CanonicalEvent, b: CanonicalEvent) => `${a.startsOn} ${a.startsAt || ''}`.localeCompare(`${b.startsOn} ${b.startsAt || ''}`);

/** Exams that are over need no room or seat, so each is one quiet row. */
function PastExams({exams}: {exams: CanonicalEvent[]}) {
  return <ul className="p-list">{exams.map(exam => <li key={exam.id} data-event-id={exam.id}><Go className="p-item" to="exam-detail" params={{eventId: exam.id}}>
    <span className="p-date" data-past>{exam.startsOn ? <><b>{dateText(exam.startsOn, {day: 'numeric'})}</b>{dateText(exam.startsOn, {month: 'short'})}</> : <b>?</b>}</span>
    <span className="p-main"><strong>{exam.courseTitle || exam.title}</strong><span>{examName(exam)}, {exam.courseCode}</span></span>
    <span className="p-end"><StatusBadge status={exam.status === 'cancelled' ? 'cancelled' : 'completed'}/></span>
  </Go></li>)}</ul>;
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
    <DeadlinesHeader active="exams"/>
    <section aria-label="Upcoming exams" className="stack">
      {names.map(name => <div key={name} className="section"><h2>{name}</h2><PhoneTickets exams={upcoming.filter(exam => examGroup(exam) === name)}/></div>)}
      {!upcoming.length && <div className="empty">
        <p>{signedOut
          ? isOffline ? 'Go online to check for new exams.' : vtop?.lastSuccessfulSyncAt ? 'No upcoming exams saved.' : 'Sign in to VTOP to see your exams.'
          : vtop?.lastErrorMessage || (vtop?.status === 'live_synced' ? 'No exams published yet.' : 'Sync to check for exams.')}</p>
        {signedOut && !isOffline && onOpenVtop && !syncJob && <Button onClick={onOpenVtop}>Sign in to VTOP</Button>}
      </div>}
    </section>
    {past.length > 0 && <section aria-label="Past exams" className="section">
      <div className="section-head"><h2>Past exams</h2>
        <button type="button" className="link small" onClick={() => { setAllPast(!allPast); setGroup('All'); }}>{allPast ? 'Show the past month' : `Show all ${past.length}`}</button></div>
      {allPast && groups.length > 1 && <div className="filters" role="group" aria-label="Filter past exams">{['All', ...groups].map(name =>
        <button key={name} type="button" aria-pressed={group === name} onClick={() => setGroup(name)}>{name}</button>)}</div>}
      {shownPast.length ? <PastExams exams={shownPast}/> : <p className="muted">No exams in the past month.</p>}
    </section>}
  </div>;
}
