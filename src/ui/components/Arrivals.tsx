import React, {useEffect, useMemo, useState} from 'react';
import {BookOpen, ClipboardCheck, FileText, Folder, Link2, ListChecks, X} from 'lucide-react';
import eye from '../assets/cat-eye.webp';
import {arrivalType, markSeen, readSeen, recentArrivals} from '../arrivals.js';
import {useApp} from '../context/AppContext.js';
import {formatRelativeAge, safeHref} from '../format.js';
import type {CanonicalEvent} from '../types.js';
import {Button} from './Button.js';

const ICONS: Record<string, typeof FileText> = {File: FileText, Page: FileText, Folder, Link: Link2, Book: BookOpen, Assignment: ClipboardCheck, Quiz: ListChecks};
const courseOf = (item: CanonicalEvent) => item.courseTitle || (item.courseCode === 'UNKNOWN' ? '' : item.courseCode);

export function useArrivals() {
  const {events, materials = []} = useApp();
  return useMemo(() => recentArrivals([...events, ...materials]), [events, materials]);
}

function Sheet({item}: {item: CanonicalEvent}) {
  const type = arrivalType(item), Icon = ICONS[type] ?? FileText, href = safeHref(item.submissionUrl);
  const body = <>
    <span className="sheet-type"><Icon size={17} aria-hidden="true"/>{type}</span>
    <strong>{item.title}</strong>
    <span className="sheet-foot">{courseOf(item)}<time dateTime={item.arrivedAt}>{formatRelativeAge(Date.parse(item.arrivedAt!))}</time></span>
  </>;
  return <li>{href ? <a className="sheet" href={href} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="sheet">{body}</div>}</li>;
}

/** New uploads as a row of sheets on the home page. */
export function ArrivalShelf() {
  const items = useArrivals();
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return <section className="section" aria-labelledby="arrivals-heading">
    <div className="section-head"><h2 id="arrivals-heading">New from your teachers</h2>
      {items.length > 4 && <button type="button" className="link small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}</div>
    <ul className="sheets">{(all ? items : items.slice(0, 4)).map(item => <Sheet key={item.id} item={item}/>)}</ul>
  </section>;
}

/** The eye opens when a sync finds something the student has not been told about on this device. */
export function ArrivalAnnouncement() {
  const items = useArrivals();
  const [closed, setClosed] = useState(0);
  const fresh = useMemo(() => { const seen = readSeen(); return items.filter(item => !seen.has(item.id)); }, [items, closed]);
  const close = () => { markSeen(fresh); setClosed(count => count + 1); };
  useEffect(() => {
    if (!fresh.length) return;
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });
  if (!fresh.length) return null;
  const courses = [...new Set(fresh.map(courseOf))].filter(Boolean), only = fresh.length === 1 ? fresh[0]! : undefined;
  const href = only && safeHref(only.submissionUrl);
  return <aside className="arrival" aria-label="New uploads">
    <img src={eye} alt="" width="2048" height="1152"/>
    <button type="button" className="icon-btn" onClick={close} aria-label="Close new uploads"><X size={18} aria-hidden="true"/></button>
    <div role="status">
      <h2>{only ? only.title : `${fresh.length} new uploads`}</h2>
      <p>{only ? `New ${arrivalType(only).toLowerCase()} in ${courses[0] ?? 'LMS'}` : courses.length > 2 ? `In ${courses.slice(0, 2).join(', ')} and ${courses.length - 2} more` : `In ${courses.join(' and ')}`}</p>
      {!only && <ul>{fresh.slice(0, 3).map(item => <li key={item.id}>{item.title}</li>)}{fresh.length > 3 && <li>and {fresh.length - 3} more</li>}</ul>}
    </div>
    <div className="actions">
      {href && <a className="btn" data-variant="primary" href={href} target="_blank" rel="noopener noreferrer" onClick={close}>Open in {only!.origin === 'vitol' ? 'VITOL' : 'LMS'}</a>}
      <Button variant={href ? 'outline' : 'primary'} onClick={close}>Got it</Button>
    </div>
  </aside>;
}
