import React, {useState} from 'react';
import {ArrowUpRight, MapPin} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {byDay, dayDistance, LINES, type Stop} from '../timeline.js';

const FIRST = 12;
const weekday = new Intl.DateTimeFormat('en-IN', {weekday: 'short', timeZone: 'Asia/Kolkata'});
const month = new Intl.DateTimeFormat('en-IN', {month: 'short', timeZone: 'Asia/Kolkata'});
const lineNames = {vtop: 'Exam', lms: 'Assignment', vitol: 'Quiz'} as const;

/** The semester ahead as a transit map: one line per portal, one stop per exam or deadline. A line ends at its last stop. */
export function SemesterLine({stops}: {stops: Stop[]}) {
  const {navigateTo} = useApp();
  const [all, setAll] = useState(false);
  const shown = all ? stops : stops.slice(0, FIRST);
  const last: Record<string, number> = {};
  stops.forEach((stop, position) => { last[stop.line] = position; });
  let index = -1;
  return <div className="line-map">
    <ol>
      {byDay(shown).map(({day, stops: items}) => {
        const date = new Date(`${day}T12:00:00+05:30`), distance = dayDistance(day);
        return <li key={day} className="line-day">
          <div className="line-date">
            <strong>{Number(day.slice(8))}</strong>
            <span>{month.format(date)}</span>
            <small>{distance === 0 ? 'Today' : distance === 1 ? 'Tomorrow' : weekday.format(date)}</small>
          </div>
          <ol>
            {items.map(stop => {
              index++;
              const {event, line} = stop, position = index;
              const open = () => event.origin === 'vtop' ? navigateTo('exam-detail', {eventId: event.id}) : navigateTo(event.origin === 'lms' ? 'assignments' : 'quizzes');
              return <li key={event.id} className="line-stop" data-line={line}>
                <span className="line-rail" aria-hidden="true">
                  {LINES.map(item => <i key={item} data-line={item} data-run={position < (last[item] ?? -1) ? 'on' : position === last[item] ? 'end' : 'off'}/>)}
                  <b/>
                </span>
                <div className="line-card">
                  <p className="line-when"><span>{lineNames[line]}</span>{stop.clock && <time dateTime={new Date(stop.at).toISOString()}>{stop.verb === 'opens' ? 'Opens ' : ''}{stop.clock}</time>}</p>
                  <button type="button" className="line-title" onClick={open}>{event.title}</button>
                  <p className="line-meta">
                    <span>{event.courseTitle || (event.courseCode === 'UNKNOWN' ? '' : event.courseCode)}</span>
                    {event.venue && <span><MapPin size={14} aria-hidden="true"/>{event.venue}{event.seatNo ? `, seat ${event.seatNo}` : ''}</span>}
                    {event.submissionUrl && <a href={event.submissionUrl} target="_blank" rel="noopener noreferrer">Open in {line === 'lms' ? 'LMS' : 'VITOL'}<ArrowUpRight size={14} aria-hidden="true"/></a>}
                  </p>
                </div>
              </li>;
            })}
          </ol>
        </li>;
      })}
    </ol>
    {stops.length > FIRST && <button type="button" className="workspace-text-link line-more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${stops.length}`}</button>}
  </div>;
}
