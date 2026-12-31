import React, {useState} from 'react';
import type {ReviewCourse} from '../../domain/courseLearning.js';
import type {ReviewReason} from '../../domain/types.js';
import {teacherName} from '../courses.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, safeHref} from '../format.js';
import {Button} from './Button.js';
import {SourceMark} from './Badge.js';

const WHY: Record<ReviewReason, string> = {
  no_timetable: 'CATlas has not read your VTOP timetable yet, so it cannot tell whether this is yours.',
  not_in_timetable: 'No course on your VTOP timetable matches this one.',
  teacher_missing: 'The portal does not name a teacher for this course.',
  teacher_differs: 'The course looks familiar, but this teacher is not on your VTOP timetable.',
  unchecked: 'CATlas could not match this to one course on your VTOP timetable.',
};

function ReviewItem({course}: {course: ReviewCourse}) {
  const {timetable, decideCourse, isOffline} = useApp();
  const rows = timetable?.registrations ?? [];
  const codes = [...new Map(rows.map(row => [row.courseCode, row.courseTitle || row.courseCode])).entries()];
  const suggested = rows.filter(row => course.suggestedClassIds.includes(row.classId));
  const [code, setCode] = useState(new Set(suggested.map(row => row.courseCode)).size === 1 ? suggested[0]!.courseCode : '');
  const [saving, setSaving] = useState<'trust' | 'ignore' | null>(null);
  const decide = async (decision: 'trust' | 'ignore') => {
    setSaving(decision);
    const own = rows.filter(row => row.courseCode === code), likely = own.filter(row => course.suggestedClassIds.includes(row.classId));
    await decideCourse(course.id, decision, decision === 'trust' ? (likely.length ? likely : own).slice(0, 4).map(row => row.classId) : undefined);
    setSaving(null);
  };
  const pick = `review-${course.id}`;
  return <li className="review-item">
    <div>
      <div className="flex flex-wrap items-baseline gap-x-3"><h3>{course.title}</h3><SourceMark source={course.source}/></div>
      <p className="small muted">{course.teachers.length ? course.teachers.map(teacherName).join(', ') : 'No teacher named'}</p>
    </div>
    <p className="small muted prose">{WHY[course.reason]}</p>
    <ul>{course.items.slice(0, 3).map(item => {
      const href = safeHref(item.url);
      return <li key={item.id}>{href ? <a className="link" href={href} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}{item.dueAt ? `, due ${formatIstDateTime(item.dueAt)}` : item.date ? `, ${item.date}` : ''}</li>;
    })}{course.items.length > 3 && <li>and {course.items.length - 3} more</li>}</ul>
    <div className="actions">
      {codes.length > 0 && <>
        <label className="sr-only" htmlFor={pick}>Which of your courses is this?</label>
        <select id={pick} className="input" style={{width: 'auto', maxWidth: '100%'}} value={code} disabled={isOffline || !!saving} onChange={event => setCode(event.target.value)}>
          <option value="" disabled>Choose your VTOP course</option>
          {codes.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
        </select>
        <Button disabled={!code || isOffline || !!saving} isLoading={saving === 'trust'} onClick={() => void decide('trust')}>This is mine</Button>
      </>}
      <Button variant="outline" disabled={isOffline || !!saving} isLoading={saving === 'ignore'} onClick={() => void decide('ignore')}>Not mine</Button>
    </div>
  </li>;
}

/** Portal courses that VTOP does not confirm. One answer covers the course and its teacher from then on. */
export function ReviewTray({source}: {source?: 'lms' | 'vitol'}) {
  const {review = []} = useApp();
  const waiting = source ? review.filter(course => course.source === source) : review;
  if (!waiting.length) return null;
  return <section className="panel" aria-labelledby="review-heading">
    <div>
      <h2 id="review-heading">{waiting.length === 1 ? 'Is this course yours?' : `Are these ${waiting.length} courses yours?`}</h2>
      <p className="small muted prose">They are in your portals but VTOP does not confirm them. Answer once and CATlas remembers it for this course and teacher.</p>
    </div>
    <ul className="rows review">{waiting.map(course => <ReviewItem key={course.id} course={course}/>)}</ul>
  </section>;
}
