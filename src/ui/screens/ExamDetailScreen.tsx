import React from 'react';
import {ArrowLeft} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {StatusBadge} from '../components/Badge.js';
import {Go} from '../components/Go.js';
import {SeatingCard} from '../components/SeatingCard.js';
import {DiffViewer} from '../components/DiffViewer.js';
import {daysAway} from '../components/StopList.js';
import {StudyList} from '../components/StudyList.js';
import {clock, examName} from '../courses.js';
import {getExamTiming, publishedExamSession} from '../../domain/examVisibility.js';

const dateFormat = new Intl.DateTimeFormat('en-IN', {weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});

export function ExamDetailScreen() {
  const {events, changes, selectedEventId, isLoading, timetable} = useApp();
  const exam = events.find(event => event.id === selectedEventId && event.origin === 'vtop');
  const back = <Go className="link justify-self-start only-wide" to="exams"><ArrowLeft size={16} aria-hidden="true"/>All exams</Go>;
  if (!exam) return <div className="page">
    {back}
    <div><h1>{isLoading ? 'Loading exam details…' : 'Exam unavailable'}</h1>
      <p className="lead-sub">{isLoading ? 'Reading your saved schedule.' : 'This exam is no longer in your visible VTOP schedule.'}</p></div>
  </div>;

  const timing = getExamTiming(exam), over = timing === 'past' || timing === 'completed';
  const status = exam.status === 'cancelled' ? 'cancelled' : over ? 'completed' : exam.status === 'moved' ? 'rescheduled'
    : exam.status === 'unconfirmed_missing' ? 'awaiting verification' : undefined;
  const starts = exam.startsOn ? new Date(exam.startsOn + 'T00:00:00Z') : undefined;
  const reporting = clock(exam.reportingAt), session = publishedExamSession(exam.examSession);
  const recorded = changes.filter(change => change.eventId === exam.id).map(change => ({
    fieldName: change.fieldName, previousValue: change.oldValue || '', newValue: change.newValue || '', detectedAt: change.detectedAt}));
  const onTimetable = timetable?.registrations.some(row => row.courseCode === exam.courseCode);
  return <div className="page exam-page">
    {back}
    <header className="page-head"><div className="course-head">{exam.startsOn && <span className="p-date only-wide" aria-hidden="true"><b>{Number(exam.startsOn.slice(8))}</b>{starts?.toLocaleDateString('en-IN', {month: 'short', timeZone: 'UTC'})}</span>}<div>
      <h1>{examName(exam)}{exam.courseTitle && exam.courseTitle !== exam.title ? `, ${exam.courseTitle}` : ''}</h1>
      <p>{onTimetable ? <Go className="link" to="course-detail" params={{courseCode: exam.courseCode}}>{exam.courseCode}</Go> : exam.courseCode}
        {exam.startsOn && !over && exam.status !== 'cancelled' ? `, ${daysAway(exam.startsOn).toLowerCase()}` : ''}</p>
    </div></div>{status && <StatusBadge status={status}/>}</header>
    {exam.status === 'cancelled' && exam.cancellationReason && <p className="notice" data-tone="bad">{exam.cancellationReason}</p>}
    <section aria-label="Exam schedule"><dl className="facts">
      <div><dt>Date</dt><dd>{starts && Number.isFinite(starts.getTime()) ? <time dateTime={exam.startsOn}>{dateFormat.format(starts)}</time> : 'Not published'}</dd></div>
      <div><dt>Time</dt><dd>{exam.startsAt ? `${clock(exam.startsAt)}${exam.endsAt ? ` to ${clock(exam.endsAt)}` : ''}` : 'Not published'}</dd></div>
      <div><dt>Report by</dt><dd>{reporting ?? 'Not published'}</dd></div>
      {session.replace(/\W/g, '').toUpperCase() !== examName(exam).replace(/\W/g, '').toUpperCase() && <div><dt>Session</dt><dd>{session}</dd></div>}
    </dl></section>
    <div className="split">
      {over ? <p className="muted">This exam is over.</p> : <StudyList exam={exam}/>}
      <div className="stack">
        <section className="section" aria-labelledby="seating-heading">
          <h2 id="seating-heading">Room and seat</h2>
          {exam.venue || exam.seatLocation || exam.seatNo
            ? <SeatingCard key={exam.id} venue={exam.venue || 'Not published'} row={exam.seatLocation} seatNo={exam.seatNo || 'Not published'}
              reportingTime={reporting} examSlot={exam.slot}/>
            : <p className="muted">VTOP has not published a room or seat yet. Sync again closer to the exam.</p>}
        </section>
        {recorded.length > 0 && <section className="section" aria-labelledby="exam-history">
          <h2 id="exam-history">Changes</h2>
          <DiffViewer changes={recorded}/>
        </section>}
      </div>
    </div>
  </div>;
}
