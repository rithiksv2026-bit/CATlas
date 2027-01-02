import React from 'react';
import {examName, initials} from '../courses.js';
import {dayName, istDay, LINES, type Stop} from '../timeline.js';
import {SourceMark} from './Badge.js';
import {Go} from './Go.js';

const DAY = 86_400_000, SPAN = 14;
const part = (time: number, options: Intl.DateTimeFormatOptions) => new Date(time).toLocaleDateString('en-IN', {...options, timeZone: 'Asia/Kolkata'});
const short = (stop: Stop) => initials(stop.event.courseTitle, stop.event.courseCode === 'UNKNOWN' ? 'Task' : stop.event.courseCode);

/** The next two weeks: one row for each portal, one column for each day. What a sync has just brought settles in from left to right. */
export function Runway({stops, arrived, now = Date.now()}: {stops: Stop[]; arrived?: Set<string>; now?: number}) {
  const days = Array.from({length: SPAN}, (_, index) => {
    const time = now + index * DAY, day = istDay(time), weekday = part(time, {weekday: 'short'});
    return {day, weekday, date: part(time, {day: 'numeric'}), flags: {
      'data-today': index === 0 || undefined, 'data-week2': index >= 7 || undefined, 'data-weekend': weekday === 'Sat' || weekday === 'Sun' || undefined}};
  });
  return <section aria-label="The next two weeks" className="runway">
    <div aria-hidden="true"/>
    {days.map(({day, weekday, date, flags}) => <div key={day} className="runway-day" aria-hidden="true" {...flags}>{weekday}<b>{date}</b></div>)}
    {LINES.map(line => <div key={line} className="runway-lane">
      <div className="runway-name"><SourceMark source={line}/></div>
      {days.map(({day, flags}, column) => {
        const own = stops.filter(stop => stop.line === line && stop.day === day), shown = own.length > 2 ? own.slice(0, 1) : own;
        return <div key={day} className="runway-cell" data-line={line} {...flags}>
          {shown.map(stop => {
            const name = `${line === 'vtop' ? examName(stop.event) : stop.event.title}${stop.event.courseTitle ? `, ${stop.event.courseTitle}` : ''}, ${stop.verb} ${dayName(stop.day, now)}${stop.clock ? ` at ${stop.clock}` : ''}`;
            const mark = {className: 'mark', title: name, 'aria-label': name, children: short(stop), 'data-new': arrived?.has(stop.event.id) || undefined, style: {'--i': column} as React.CSSProperties};
            return line === 'vtop' ? <Go key={stop.event.id} to="exam-detail" params={{eventId: stop.event.id}} data-exam {...mark}/>
              : <Go key={stop.event.id} to={line === 'lms' ? 'assignments' : 'quizzes'} {...mark}/>;
          })}
          {own.length > shown.length && <Go className="mark" to={line === 'vtop' ? 'exams' : line === 'lms' ? 'assignments' : 'quizzes'} aria-label={`${own.length - shown.length} more ${dayName(day, now)}`}>+{own.length - shown.length}</Go>}
        </div>;
      })}
    </div>)}
  </section>;
}
