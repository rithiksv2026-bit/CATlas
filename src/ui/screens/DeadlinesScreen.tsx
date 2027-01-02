import React from 'react';
import {Go} from '../components/Go.js';
import {ReviewTray} from '../components/ReviewTray.js';
import {StopList} from '../components/StopList.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, safeHref} from '../format.js';
import {upcomingStops} from '../timeline.js';
import type {CanonicalEvent, SourceStatusReport} from '../types.js';

const TABS = [{source: 'lms', to: 'assignments', name: 'LMS', what: 'assignments'}, {source: 'vitol', to: 'quizzes', name: 'VITOL', what: 'quizzes'}] as const;

function statusNote(name: string, report?: SourceStatusReport) {
  if (report?.status === 'auth_required') return `${name} signed you out. Sign in again under Sources to get new work.`;
  if (report?.lastErrorCode === 'RATE_LIMITED') return `${name} asked CATlas to slow down. Wait a few minutes, then sync again.`;
  if (report?.status === 'degraded') return 'Some courses could not be read. What CATlas could confirm is shown. Sync again to refresh.';
  if (!report?.isConfigured) return `${name} is not connected. Connect it under Sources.`;
}

function WorkRows({items}: {items: CanonicalEvent[]}) {
  return <ul className="rows">{items.map(event => {
    const href = safeHref(event.submissionUrl), when = event.dueAt ? formatIstDateTime(event.dueAt) : event.calendarDate ?? event.startsOn;
    return <li key={event.id} className="row" style={{gridTemplateColumns: 'minmax(0, 1fr) auto'}} data-event-id={event.id} data-done>
      <div>{href ? <a className="row-title" href={href} target="_blank" rel="noopener noreferrer">{event.title}</a> : <span className="row-title">{event.title}</span>}
        <p className="row-sub">{event.courseTitle || event.courseCode}</p></div>
      <span className="row-time">{when ?? 'No date published'}</span>
    </li>;
  })}</ul>;
}

export function DeadlinesScreen({source: asked}: {source?: 'lms' | 'vitol'}) {
  const {events, sourceReports, review = []} = useApp();
  const stops = upcomingStops(events).filter(stop => stop.line !== 'vtop');
  // Without a chosen tab, open the portal with the nearest deadline.
  const source = asked ?? (stops[0]?.line === 'vitol' ? 'vitol' : 'lms');
  const tab = TABS.find(item => item.source === source)!, report = sourceReports[source];
  const ahead = stops.filter(stop => stop.line === source), aheadIds = new Set(ahead.map(stop => stop.event.id));
  const rest = events.filter(event => event.origin === source && !aheadIds.has(event.id));
  const finished = rest.filter(event => event.status === 'completed' || event.status === 'cancelled');
  const undated = rest.filter(event => !finished.includes(event) && !event.dueAt && !event.calendarDate && !event.startsOn);
  const passed = rest.filter(event => !finished.includes(event) && !undated.includes(event)).sort((a, b) => (b.dueAt ?? b.startsOn ?? '').localeCompare(a.dueAt ?? a.startsOn ?? ''));
  const note = statusNote(tab.name, report);
  return <div className="page">
    <header className="page-head"><div><h1>Deadlines</h1><p>Only work from courses that your VTOP timetable confirms.</p></div></header>
    <nav className="tabs" aria-label="Deadline sources">{TABS.map(item => <Go key={item.source} to={item.to} aria-current={item.source === source ? 'page' : undefined}>
      {item.name} {item.what}<span className="num">{stops.filter(stop => stop.line === item.source).length + review.filter(course => course.source === item.source).length || ''}</span>
    </Go>)}</nav>
    {note && <div className="notice" data-tone={report?.isConfigured ? 'warn' : undefined} role="status"><p>{note}</p><Go className="link" to="sources">Open Sources</Go></div>}
    <ReviewTray source={asked}/>
    <section className="section" aria-label={`Upcoming ${tab.what}`}>
      {ahead.length ? <StopList stops={ahead} showSource={false}/> : !note && <div className="empty"><p>{report?.lastSuccessfulSyncAt ? `No ${tab.what} are due. New ones appear here after a sync.` : `Sync ${tab.name} to check for ${tab.what}.`}</p></div>}
    </section>
    {([['No date published', undated], ['Past their deadline', passed], ['Finished', finished]] as const).map(([name, items]) => items.length > 0 &&
      <section key={name} className="section" aria-label={name}><details open={name === 'No date published'}><summary className="font-semibold">{name} <span className="faint num">{items.length}</span></summary><WorkRows items={items}/></details></section>)}
  </div>;
}
