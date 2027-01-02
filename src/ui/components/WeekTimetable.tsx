import React, {useState} from 'react';
import {DAYS, type Day} from '../../domain/vitSlots.js';
import {clock, type Course} from '../courses.js';
import {Go} from './Go.js';
import {PhoneTimetable, usePhone} from './Phone.js';

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const DAY_NAMES: Record<Day, string> = {Mon: 'Monday', Tue: 'Tuesday', Wed: 'Wednesday', Thu: 'Thursday', Fri: 'Friday'};
export const todayName = (now = Date.now()) => new Date(now).toLocaleDateString('en-US', {weekday: 'short', timeZone: 'Asia/Kolkata'}) as Day;
export function classesOn(courses: Course[], day: Day) {
  return courses.flatMap(course => course.meetings.filter(meeting => meeting.day === day).map(meeting => ({course, meeting})))
    .sort((a, b) => a.meeting.startsAt.localeCompare(b.meeting.startsAt));
}

export function ClassRows({courses, day}: {courses: Course[]; day: Day}) {
  const classes = classesOn(courses, day);
  if (!classes.length) return <p className="muted">No classes on {DAY_NAMES[day]}.</p>;
  return <ul className="rows">{classes.map(({course, meeting}) => <li key={course.code + meeting.code} className="row">
    <span className="row-time">{clock(meeting.startsAt)}</span>
    <div>
      <Go className="row-title" to="course-detail" params={{courseCode: course.code}}>{course.title}</Go>
      <p className="row-sub">{[meeting.lab ? 'Lab' : '', meeting.venue ?? '', `until ${clock(meeting.endsAt)}`].filter(Boolean).join(', ')}</p>
    </div>
  </li>)}</ul>;
}

/** Class times worked out from the slot codes on the VTOP timetable. */
export function WeekTimetable({courses, now = Date.now()}: {courses: Course[]; now?: number}) {
  const today = todayName(now), phone = usePhone();
  const [day, setDay] = useState<Day>(DAYS.includes(today) ? today : 'Mon');
  const all = courses.flatMap(course => course.meetings.map(meeting => ({course, meeting})));
  if (!all.length) return null;
  if (phone) return <PhoneTimetable courses={courses} today={today}/>;
  const from = Math.floor(Math.min(...all.map(({meeting}) => minutes(meeting.startsAt))) / 60), to = Math.ceil(Math.max(...all.map(({meeting}) => minutes(meeting.endsAt))) / 60);
  const place = (time: string) => (minutes(time) - from * 60) / 60 * 46;
  return <>
    <div className="week only-wide" style={{['--hours' as string]: to - from}} aria-label="Weekly timetable" role="group">
      <div className="week-day" aria-hidden="true"/>
      {DAYS.map(name => <div key={name} className="week-day" data-today={name === today || undefined}>{DAY_NAMES[name]}</div>)}
      <div className="week-hours" aria-hidden="true">{Array.from({length: to - from - 1}, (_, index) => from + index + 1).map(hour => <span key={hour} style={{top: (hour - from) * 46}}>{hour % 12 || 12} {hour < 12 ? 'am' : 'pm'}</span>)}</div>
      {DAYS.map(name => <div key={name} className="week-col" role="group" aria-label={DAY_NAMES[name]} data-today={name === today || undefined}>
        {classesOn(courses, name).map(({course, meeting}) => <Go key={course.code + meeting.code} className="class" to="course-detail" params={{courseCode: course.code}}
          style={{top: place(meeting.startsAt) + 1, height: place(meeting.endsAt) - place(meeting.startsAt) - 2}}
          title={`${course.title}, ${clock(meeting.startsAt)} to ${clock(meeting.endsAt)}${meeting.venue ? `, ${meeting.venue}` : ''}`}>
          <b>{course.title}</b><span className="sr-only">, {clock(meeting.startsAt)} to {clock(meeting.endsAt)}, </span><span>{[meeting.venue, meeting.code].filter(Boolean).join(', ')}</span>
        </Go>)}
      </div>)}
    </div>
    <div className="only-narrow">
      <div className="segmented mb-2" role="group" aria-label="Day">{DAYS.map(name => <button key={name} type="button" aria-pressed={day === name} onClick={() => setDay(name)}>{name}</button>)}</div>
      <ClassRows courses={courses} day={day}/>
    </div>
  </>;
}
