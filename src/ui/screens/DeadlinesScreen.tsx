import React from 'react';
import {ClipboardCheck, ListChecks} from 'lucide-react';
import {Go} from '../components/Go.js';
import {ReviewTray} from '../components/ReviewTray.js';
import {StopList} from '../components/StopList.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, safeHref} from '../format.js';
import {upcomingStops} from '../timeline.js';
import type {CanonicalEvent, SourceStatusReport} from '../types.js';

const TABS = [{source: 'lms', to: 'assignments', name: 'LMS', what: 'assignments'}, {source: 'vitol', to: 'quizzes', name: 'VITOL', what: 'quizzes'}] as const;

function statusNote(name: string, report?: SourceStatusReport) {
  if (report?.status === 'auth_required') return `${name} signed you out.`;
  if (report?.lastErrorCode === 'RATE_LIMITED') return `${name} is busy. Sync again in a few minutes.`;
  if (report?.status === 'degraded') return 'Some courses could not be read. Sync again.';
  if (!report?.isConfigured) return `${name} is not connected.`;
}

function WorkRows({items}: {items: CanonicalEvent[]}) {
  return <ul className="p-list">{items.map(event => {
    const href = safeHref(event.submissionUrl), when = event.dueAt ? formatIstDateTime(event.dueAt) : event.calendarDate ?? event.startsOn;
    const body = <><span className="p-icon" data-line={event.origin}>{event.origin === 'vitol' ? <ListChecks size={20} aria-hidden="true"/> : <ClipboardCheck size={20} aria-hidden="true"/>}</span>
      <span className="p-main"><strong>{event.title}</strong><span>{event.courseTitle || event.courseCode}</span></span>
      <span className="p-end">{when ?? 'No date published'}</span></>;
    return <li key={event.id} data-event-id={event.id}>{href ? <a className="p-item p-old" href={href} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="p-item p-old">{body}</div>}</li>;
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
    <header className="page-head"><div><h1>Deadlines</h1></div></header>
    <nav className="tabs" aria-label="Deadline sources">{TABS.map(item => <Go key={item.source} to={item.to} aria-current={item.source === source ? 'page' : undefined}>
      {item.name} {item.what}<span className="num">{stops.filter(stop => stop.line === item.source).length + review.filter(course => course.source === item.source).length || ''}</span>
    </Go>)}</nav>
    {note && <div className="notice" data-tone={report?.isConfigured ? 'warn' : undefined} role="status"><p>{note}</p><Go className="link" to="sources">Open Sources</Go></div>}
    <section className="section" aria-label={`Upcoming ${tab.what}`}>
      {ahead.length ? <StopList stops={ahead}/> : !note && <div className="empty"><p>{report?.lastSuccessfulSyncAt ? `No ${tab.what} due.` : `Sync ${tab.name} to check for ${tab.what}.`}</p></div>}
    </section>
    <ReviewTray source={asked}/>
    {([['No date published', undated], ['Past their deadline', passed], ['Finished', finished]] as const).map(([name, items]) => items.length > 0 &&
      <section key={name} className="section" aria-label={name}><details open={name === 'No date published'}><summary className="font-semibold">{name} <span className="faint num">{items.length}</span></summary><WorkRows items={items}/></details></section>)}
  </div>;
}
