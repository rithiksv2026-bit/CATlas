import React, {useState} from 'react';
import type {ReviewCourse} from '../../domain/courseLearning.js';
import {teacherName} from '../courses.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, safeHref} from '../format.js';
import {Button} from './Button.js';
import {SourceMark} from './Badge.js';

function ReviewItem({course}: {course: ReviewCourse}) {
  const {timetable, decideCourse, isOffline} = useApp();
  const [saving, setSaving] = useState('');
  // Theory and lab of one teacher are one answer.
  const options = new Map<string, {title: string; teacher: string; classIds: string[]}>();
  for (const row of timetable?.registrations ?? []) {
    if (!course.suggestedClassIds.includes(row.classId)) continue;
    const teacher = teacherName(row.faculty), key = `${row.courseCode} ${teacher}`;
    const option = options.get(key) ?? {title: row.courseTitle || row.courseCode, teacher, classIds: []};
    option.classIds.push(row.classId);
    options.set(key, option);
  }
  const choices = [...options], only = choices.length === 1 ? choices[0]![1] : undefined;
  const titles = new Set(choices.map(([, option]) => option.title));
  const decide = async (key: string, classIds?: string[]) => {
    setSaving(key);
    await decideCourse(course.id, classIds ? 'trust' : 'ignore', classIds?.slice(0, 4));
    setSaving('');
  };
  const busy = isOffline || !!saving;
  return <li className="review-item">
    <div className="flex flex-wrap items-baseline gap-x-3"><h3>{titles.size === 1 ? [...titles][0] : course.title}</h3><SourceMark source={course.source}/></div>
    <ul>{course.items.slice(0, 3).map(item => {
      const href = safeHref(item.url);
      return <li key={item.id}>{href ? <a className="link" href={href} target="_blank" rel="noopener noreferrer">{item.title}</a> : item.title}{item.dueAt ? `, due ${formatIstDateTime(item.dueAt)}` : item.date ? `, ${item.date}` : ''}</li>;
    })}{course.items.length > 3 && <li>and {course.items.length - 3} more</li>}</ul>
    {choices.length > 0 && <>
      <p>{only ? only.teacher ? <>Is this from <strong>{only.teacher}</strong>?</> : 'Is this yours?' : 'Who is this from?'}</p>
      <div className="actions">
        {choices.map(([key, option]) => <Button key={key} disabled={busy} isLoading={saving === key} onClick={() => void decide(key, option.classIds)}>{only ? 'Yes' : titles.size > 1 || !option.teacher ? [option.title, option.teacher].filter(Boolean).join(', ') : option.teacher}</Button>)}
        <Button variant="outline" disabled={busy} isLoading={saving === 'no'} onClick={() => void decide('no')}>{only ? 'No' : 'Not mine'}</Button>
      </div>
    </>}
  </li>;
}

/** Work on a page that several teachers share. One answer covers the course from then on. */
export function ReviewTray({source}: {source?: 'lms' | 'vitol'}) {
  const {review = [], timetable} = useApp();
  const waiting = source ? review.filter(course => course.source === source) : review;
  if (!waiting.length) return null;
  return <section className="panel" aria-labelledby="review-heading">
    <h2 id="review-heading">{timetable ? 'Quick check' : 'Sync VTOP to sort these'}</h2>
    <ul className="rows review">{waiting.map(course => <ReviewItem key={course.id} course={course}/>)}</ul>
  </section>;
}
