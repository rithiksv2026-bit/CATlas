import React, {useState} from 'react';
import {ArrowUpRight} from 'lucide-react';
import {examName} from '../courses.js';
import {safeHref} from '../format.js';
import {byDay, dayDistance, type Stop} from '../timeline.js';
import {SourceMark} from './Badge.js';
import {Go} from './Go.js';
import {PhoneStops, usePhone} from './Phone.js';

const longDay = (day: string) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata'});
export function daysAway(day: string, now?: number) {
  const days = dayDistance(day, now);
  return days === 0 ? 'Today' : days === 1 ? 'Tomorrow' : `In ${days} days`;
}

/** Exams and deadlines in the order they arrive, grouped by day. */
export function StopList({stops, showSource = true, arrived, first = 8}: {stops: Stop[]; showSource?: boolean; first?: number; arrived?: Set<string>}) {
  const [all, setAll] = useState(false);
  if (usePhone()) return <PhoneStops stops={stops} first={first} arrived={arrived}/>;
  return <div className="stops">
    {byDay(all ? stops : stops.slice(0, first)).map(({day, stops: items}) => <div key={day} className="day">
      <h3 className="day-name"><time dateTime={day}>{longDay(day)}</time><span>{daysAway(day)}</span></h3>
      <ul className="rows">{items.map(stop => {
        const {event, line} = stop, href = safeHref(event.submissionUrl);
        const course = event.courseTitle || (event.courseCode === 'UNKNOWN' ? '' : event.courseCode);
        return <li key={event.id} className="row" data-event-id={event.id} data-new={arrived?.has(event.id) || undefined}>
          <span className="row-time">{stop.clock ?? 'All day'}</span>
          <div>
            {line === 'vtop'
              ? <Go className="row-title" to="exam-detail" params={{eventId: event.id}}>{examName(event)}{course && `, ${course}`}</Go>
              : href ? <a className="row-title" href={href} target="_blank" rel="noopener noreferrer">{event.title} <ArrowUpRight className="inline" size={14} aria-label={`opens ${line === 'lms' ? 'LMS' : 'VITOL'}`}/></a>
                : <span className="row-title">{event.title}</span>}
            <p className="row-sub">{line === 'vtop' ? event.venue ? `${event.venue}${event.seatNo ? `, seat ${event.seatNo}` : ''}` : 'Room not published yet'
              : [stop.verb === 'opens' ? 'Opens' : '', course].filter(Boolean).join(': ')}</p>
          </div>
          {showSource && <div className="row-side"><SourceMark source={line}/></div>}
        </li>;
      })}</ul>
    </div>)}
    {stops.length > first && <button type="button" className="link mt-4" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${stops.length}`}</button>}
  </div>;
}
