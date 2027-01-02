import React, {useEffect, useMemo, useState} from 'react';
import {BookOpen, ClipboardCheck, FileText, Folder, Link2, ListChecks, X} from 'lucide-react';
import eye from '../assets/cat-eye.webp';
import {arrivalType, markSeen, readSeen, recentArrivals} from '../arrivals.js';
import {useApp} from '../context/AppContext.js';
import {formatRelativeAge, safeHref} from '../format.js';
import type {CanonicalEvent} from '../types.js';
import {Button} from './Button.js';
import {Go} from './Go.js';

const ICONS: Record<string, typeof FileText> = {File: FileText, Page: FileText, Folder, Link: Link2, Book: BookOpen, Assignment: ClipboardCheck, Quiz: ListChecks};
const courseOf = (item: CanonicalEvent) => item.courseTitle || (item.courseCode === 'UNKNOWN' ? '' : item.courseCode);

export function useArrivals() {
  const {events, materials = []} = useApp();
  return useMemo(() => recentArrivals([...events, ...materials]), [events, materials]);
}

function Sheet({item}: {item: CanonicalEvent}) {
  const type = arrivalType(item), Icon = ICONS[type] ?? FileText, href = safeHref(item.submissionUrl);
  const body = <>
    <span className="sheet-type"><Icon size={17} aria-hidden="true"/>{type}{item.arrivedAt && <b>New</b>}</span>
    <strong>{item.title}</strong>
    <span className="sheet-foot">{courseOf(item)}{item.arrivedAt && <time dateTime={item.arrivedAt}>{formatRelativeAge(Date.parse(item.arrivedAt))}</time>}</span>
  </>;
  return <li>{href ? <a className="sheet" href={href} target="_blank" rel="noopener noreferrer">{body}</a> : <div className="sheet">{body}</div>}</li>;
}

const moduleNumber = (item: CanonicalEvent) => Number(item.sourceEventId.split(':').at(-1)) || 0;
/** What is on LMS already, newest first. Every course gets a turn before a busy one gets its second. */
export function postedBefore(items: CanonicalEvent[], now = Date.now()) {
  const turns = new Map<string, number>();
  return items.filter(item => item.origin === 'lms' && item.status !== 'completed' && item.status !== 'cancelled' && !(item.dueAt && Date.parse(item.dueAt) < now))
    .sort((a, b) => moduleNumber(b) - moduleNumber(a))
    .map(item => { const turn = turns.get(item.courseCode) ?? 0; turns.set(item.courseCode, turn + 1); return {item, turn}; })
    .sort((a, b) => a.turn - b.turn).map(({item}) => item);
}

const FIRST = 4, MOST = 24;
/** Everything teachers put on LMS: what is new first, then the latest of each course. */
export function TeacherPosts() {
  const {events, materials = [], sourceReports, dailySync, setDailySync, isOffline} = useApp();
  const fresh = useArrivals(), lms = sourceReports.lms;
  const items = useMemo(() => {
    const ids = new Set(fresh.map(item => item.id));
    return [...fresh, ...postedBefore([...events, ...materials]).filter(item => !ids.has(item.id))].slice(0, Math.max(MOST, fresh.length));
  }, [fresh, events, materials]);
  const [all, setAll] = useState(false), [saving, setSaving] = useState(false);
  const signedOut = lms?.status === 'auth_required', ready = !!lms?.isConfigured || !!lms?.lastSuccessfulSyncAt;
  return <section className="section" aria-labelledby="arrivals-heading">
    <div className="section-head"><h2 id="arrivals-heading">From your teachers</h2>
      {items.length > FIRST && <button type="button" className="link small" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${items.length}`}</button>}</div>
    {items.length > 0 ? <ul className="sheets">{(all ? items : items.slice(0, FIRST)).map(item => <Sheet key={item.id} item={item}/>)}</ul>
      : <p className="muted">{ready && !signedOut ? 'Nothing posted on your LMS course pages yet.' : 'Assignments, files and folders from LMS appear here.'}</p>}
    <div className="posts-foot">
      <p className="small muted">{signedOut ? 'LMS signed you out.' : !ready ? 'LMS is not connected.' : lms?.lastSuccessfulSyncAt ? `LMS checked ${formatRelativeAge(Date.parse(lms.lastSuccessfulSyncAt))}.` : 'LMS has not been read completely yet.'}</p>
      {!isOffline && (signedOut || !ready ? <Go className="btn" data-variant="outline" data-size="sm" to="sources">Connect LMS</Go>
        : lms?.connectionMethod !== 'companion' && dailySync?.available && !dailySync.enabled && <Button size="sm" variant="outline" isLoading={saving} disabled={saving} onClick={async () => { setSaving(true); try { await setDailySync(true); } finally { setSaving(false); } }}>Check automatically</Button>)}
    </div>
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
  const show = () => { close(); document.getElementById('arrivals-heading')?.scrollIntoView({block: 'start'}); };
  return <aside className="arrival" aria-label="New uploads">
    <img src={eye} alt="" width="2048" height="1152"/>
    <button type="button" className="icon-btn" onClick={close} aria-label="Close new uploads"><X size={18} aria-hidden="true"/></button>
    <div role="status">
      <h2>{only ? only.title : `${fresh.length} new uploads`}</h2>
      <p>{only ? `New ${arrivalType(only).toLowerCase()} in ${courses[0] ?? 'LMS'}` : courses.length > 2 ? `In ${courses.slice(0, 2).join(', ')} and ${courses.length - 2} more` : `In ${courses.join(' and ')}`}</p>
    </div>
    <div className="actions">
      {href && <a className="btn" data-variant="primary" href={href} target="_blank" rel="noopener noreferrer" onClick={close}>Open in {only!.origin === 'vitol' ? 'VITOL' : 'LMS'}</a>}
      {!only && <Button onClick={show}>See them</Button>}
      <Button variant={href || !only ? 'outline' : 'primary'} onClick={close}>Got it</Button>
    </div>
  </aside>;
}
