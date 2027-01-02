import React from 'react';
import {ClipboardCheck, ListChecks} from 'lucide-react';
import {Go} from '../components/Go.js';
import {ReviewTray} from '../components/ReviewTray.js';
import {StopList} from '../components/StopList.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, safeHref} from '../format.js';
import {dayDistance, upcomingStops, type Stop} from '../timeline.js';
import type {CanonicalEvent, SourceStatusReport} from '../types.js';

const SOURCES = [{source: 'lms', to: 'assignments', name: 'LMS', what: 'assignments'}, {source: 'vitol', to: 'quizzes', name: 'VITOL', what: 'quizzes'}] as const;

function statusNote(name: string, report?: SourceStatusReport) {
  if (report?.status === 'auth_required') return `${name} signed you out.`;
  if (!report?.isConfigured) return `${name} is not connected.`;
}
/** Details of an incomplete sync stay in Sources. Here it only must not promise that nothing is due. */
const fullyRead = (report?: SourceStatusReport) => !!report?.lastSuccessfulSyncAt && report.status !== 'degraded' && report.status !== 'auth_required';

function WorkRows({items}: {items: CanonicalEvent[]}) {
  return <ul className="p-list">{items.map(event => {
    const href = safeHref(event.submissionUrl), when = event.dueAt ? formatIstDateTime(event.dueAt) : event.calendarDate ?? event.startsOn;
    const body = <><span className="p-icon" data-line={event.origin}>{event.origin === 'vitol' ? <ListChecks size={20} aria-hidden="true"/> : <ClipboardCheck size={20} aria-hidden="true"/>}</span>
      <span className="p-main"><strong>{event.title}</strong><span>{event.courseTitle || event.courseCode}</span></span>
      <span className="p-end">{when ?? 'No date published'}</span></>;
    return <li key={event.id} data-event-id={event.id}>{href ? <a className="p-item p-old" href={href} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="p-item p-old">{body}</div>}</li>;
  })}</ul>;
}

export function DeadlinesHeader({active}: {active: 'deadlines' | 'exams' | 'assignments' | 'quizzes'}) {
  const {events, review = []} = useApp();
  const stops = upcomingStops(events);
  const exams = stops.filter(stop => stop.line === 'vtop').length;
  const assignments = stops.filter(stop => stop.line === 'lms').length + review.filter(course => course.source === 'lms').length;
  const quizzes = stops.filter(stop => stop.line === 'vitol').length + review.filter(course => course.source === 'vitol').length;
  const tabs = [
    {to: 'deadlines', label: 'All', count: exams + assignments + quizzes},
    {to: 'exams', label: 'Exams', count: exams},
    {to: 'assignments', label: 'Assignments', count: assignments},
    {to: 'quizzes', label: 'Quizzes', count: quizzes},
  ] as const;
  return <>
    <header className="page-head"><div><h1>Exams and deadlines</h1></div></header>
    <nav className="tabs" aria-label="Exams and deadlines">{tabs.map(tab => <Go key={tab.to} to={tab.to} aria-current={tab.to === active ? 'page' : undefined}>
      {tab.label}{tab.count > 0 && <span className="num">{tab.count}</span>}
    </Go>)}</nav>
  </>;
}

function splitRest(events: CanonicalEvent[], aheadIds: Set<string>) {
  const rest = events.filter(event => !aheadIds.has(event.id));
  const finished = rest.filter(event => event.status === 'completed' || event.status === 'cancelled');
  const undated = rest.filter(event => !finished.includes(event) && !event.dueAt && !event.calendarDate && !event.startsOn);
  const passed = rest.filter(event => !finished.includes(event) && !undated.includes(event)).sort((a, b) => (b.dueAt ?? b.startsOn ?? '').localeCompare(a.dueAt ?? a.startsOn ?? ''));
  return [['No date published', undated], ['Past their deadline', passed], ['Finished', finished]] as const;
}

export function DeadlinesScreen({source}: {source?: 'lms' | 'vitol'}) {
  const {events, review = [], sourceReports} = useApp();
  const allStops = upcomingStops(events);

  if (!source) {
    const aheadIds = new Set(allStops.map(stop => stop.event.id));
    const groups: Array<[string, Stop[]]> = [
      ['This week', allStops.filter(stop => dayDistance(stop.day) <= 6)],
      ['Next week', allStops.filter(stop => { const d = dayDistance(stop.day); return d >= 7 && d <= 13; })],
      ['Later', allStops.filter(stop => dayDistance(stop.day) > 13)],
    ];
    const problems = SOURCES.map(item => ({note: statusNote(item.name, sourceReports[item.source]), configured: !!sourceReports[item.source]?.isConfigured}))
      .filter((item): item is {note: string; configured: boolean} => Boolean(item.note));
    const notes = [...new Set(problems.map(item => item.note))];
    const sections = splitRest(events.filter(event => event.origin === 'lms' || event.origin === 'vitol'), aheadIds);
    return <div className="page">
      <DeadlinesHeader active="deadlines"/>
      {notes.length > 0 && <div className="notice" data-tone={problems.some(item => item.configured) ? 'warn' : undefined} role="status">
        <p>{notes.join(' ')}</p>
        <Go className="link" to="sources">Open Sources</Go>
      </div>}
      <ReviewTray/>
      {allStops.length > 0 ? groups.map(([heading, items]) => items.length > 0 &&
        <section key={heading} className="section" aria-label={heading}><h2>{heading}</h2><StopList stops={items} first={50}/></section>)
        : <div className="empty"><p>{sourceReports.vtop?.lastSuccessfulSyncAt && !review.length && SOURCES.every(item => fullyRead(sourceReports[item.source])) ? "You're free. Nothing is due." : 'Nothing here right now.'}</p></div>}
      {sections.map(([name, items]) => items.length > 0 &&
        <section key={name} className="section" aria-label={name}><details open={name === 'No date published'}><summary className="font-semibold">{name} <span className="faint num">{items.length}</span></summary><WorkRows items={items}/></details></section>)}
    </div>;
  }

  const tab = SOURCES.find(item => item.source === source)!, report = sourceReports[source];
  const ahead = allStops.filter(stop => stop.line === source), aheadIds = new Set(ahead.map(stop => stop.event.id));
  const sections = splitRest(events.filter(event => event.origin === source), aheadIds);
  const note = statusNote(tab.name, report);
  return <div className="page">
    <DeadlinesHeader active={tab.to}/>
    {note && <div className="notice" data-tone={report?.isConfigured ? 'warn' : undefined} role="status"><p>{note}</p><Go className="link" to="sources">Open Sources</Go></div>}
    <ReviewTray source={source}/>
    <section className="section" aria-label={`Upcoming ${tab.what}`}>
      {ahead.length ? <StopList stops={ahead}/> : !note && <div className="empty"><p>{fullyRead(report) && !review.some(course => course.source === source) ? `You're free. No ${tab.what} due.` : 'Nothing here right now.'}</p></div>}
    </section>
    {sections.map(([name, items]) => items.length > 0 &&
      <section key={name} className="section" aria-label={name}><details open={name === 'No date published'}><summary className="font-semibold">{name} <span className="faint num">{items.length}</span></summary><WorkRows items={items}/></details></section>)}
  </div>;
}
