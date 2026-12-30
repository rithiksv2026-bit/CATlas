import React, {useMemo, useState} from 'react';
import {ArrowRight, MapPin} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {ExamTicketCard} from '../components/ExamTicketCard.js';
import {Button} from '../components/Button.js';
import {SemesterLine} from '../components/SemesterLine.js';
import {dayName,examDataIsStale,upcomingStops} from '../timeline.js';
import {getExamTiming,isRecentPastExam,isVisibleOfficialExam} from '../../domain/examVisibility.js';
import {formatRelativeAge} from '../format.js';
import type {CanonicalEvent, SourceStatusReport} from '../types.js';

const PAST_CATEGORY_ORDER = ['CAT I', 'CAT II', 'CAT', 'FAT', 'Lab', 'Other'] as const;

export function pastExamCategory(event: CanonicalEvent): string {
  const title = event.title || '';
  if (/\bcat\s*(?:-|–)?\s*(?:1|i)\b/i.test(title)) return 'CAT I';
  if (/\bcat\s*(?:-|–)?\s*(?:2|ii)\b/i.test(title)) return 'CAT II';
  if (event.kind === 'cat' || /\bcat\b/i.test(title)) return 'CAT';
  if (event.kind === 'fat' || /\bfat\b/i.test(title)) return 'FAT';
  if ((event.kind as string) === 'lab' || /\blab\b/i.test(title)) return 'Lab';
  return 'Other';
}

function ExamGroups({upcoming,past,allPast,compact=false,onOpenVtop}:{upcoming:CanonicalEvent[];past:CanonicalEvent[];allPast:CanonicalEvent[];compact?:boolean;onOpenVtop?:()=>void}) {
  const {navigateTo,sourceReports,isOffline,syncJob}=useApp();
  const [showAllPast,setShowAllPast]=useState(false);
  const [pastCategory,setPastCategory]=useState('All');
  const vtop=sourceReports.vtop;
  const needsSignIn=vtop?.status==='auth_required' || vtop?.status==='unconfigured';
  const cards=(list:CanonicalEvent[])=>list.map((event,index)=><ExamTicketCard key={event.id} event={event} index={Math.min(index, 7)} density={compact ? 'dashboard' : undefined}>
    <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exam-detail',{eventId:event.id})}>Exam details and seating <ArrowRight size={15} aria-hidden="true"/></button>
  </ExamTicketCard>);
  const categoryCounts=new Map<string,number>();
  for (const event of allPast) {
    const category=pastExamCategory(event);
    categoryCounts.set(category,(categoryCounts.get(category) ?? 0)+1);
  }
  const categoryOptions=PAST_CATEGORY_ORDER.filter(cat=>categoryCounts.has(cat));
  const activeCategory=pastCategory==='All' || categoryCounts.has(pastCategory) ? pastCategory : 'All';
  const displayedPast=showAllPast
    ? allPast.filter(event=>activeCategory==='All' || pastExamCategory(event)===activeCategory)
    : past;
  return <>
    <section aria-label="Upcoming exams" className="workspace-panel workspace-exam-panel">
      <div className="workspace-section-heading">
        <div><p className="workspace-kicker">VTOP</p><h2>Upcoming exams</h2></div>
        {compact && <button type="button" className="workspace-text-link" onClick={()=>navigateTo('exams')}>All exams <ArrowRight size={15} aria-hidden="true"/></button>}
      </div>
      {upcoming.length ? <div className="space-y-3">{cards(compact?upcoming.slice(0,2):upcoming)}</div>
        : needsSignIn ? <div className="workspace-note flex flex-wrap items-center justify-between gap-2">
          <p>{isOffline ? 'Go online to check for new exams.' : vtop?.lastSuccessfulSyncAt ? 'No upcoming exams in your saved schedule.' : 'Sign in to VTOP to check for new exams.'}</p>
          {!isOffline && onOpenVtop && !syncJob && <button type="button" className="workspace-text-link" onClick={onOpenVtop}>
            {vtop?.status==='auth_required' ? 'Sign in to VTOP' : 'Connect VTOP'}
          </button>}
        </div> : <p className="workspace-note">{sourceReports.vtop?.lastErrorMessage ||
          (sourceReports.vtop?.status==='live_synced'?'No upcoming exams were returned.':'Sync VTOP to check for upcoming exams.')}</p>}
    </section>
    {(past.length>0 || allPast.length>0) && <section aria-label="Recent past exams" className="workspace-panel">
      <details open={!compact || showAllPast}>
        <summary className="workspace-disclosure">Recent past exams <span>{showAllPast ? allPast.length : past.length}</span></summary>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
          {!showAllPast && <p className="text-xs text-[var(--ink-2)]">{past.length===0 ? 'No exams in the past month. Exams from the past month are shown by default.' : 'Exams from the past month are shown.'}</p>}
          {allPast.length>0 && <button type="button" className="workspace-text-link" onClick={()=>setShowAllPast(v=>{if(v)setPastCategory('All');return !v;})}>
            {showAllPast ? 'Show past month only' : `View all past exams by category (${allPast.length})`}
          </button>}
        </div>
        {showAllPast && <div className="calendar-filters mt-3" role="group" aria-label="Filter past exams by category">
          <button type="button" aria-pressed={activeCategory==='All'} onClick={()=>setPastCategory('All')}>All ({allPast.length})</button>
          {categoryOptions.map(category=><button key={category} type="button" aria-pressed={activeCategory===category} onClick={()=>setPastCategory(category)}>
            {category} ({categoryCounts.get(category)})
          </button>)}
        </div>}
        {displayedPast.length>0 && <div className="mt-4 space-y-3">{cards(displayedPast)}</div>}
      </details>
    </section>}
  </>;
}

function useExamGroups() {
  const {events}=useApp();
  const exams=events.filter(event=>event.origin==='vtop' && isVisibleOfficialExam(event));
  const isPast=(event:CanonicalEvent)=>{
    const timing=getExamTiming(event);
    return timing==='past' || timing==='completed';
  };
  const sortDesc=(a:CanonicalEvent,b:CanonicalEvent)=>(b.startsOn || '').localeCompare(a.startsOn || '');
  return {
    upcoming:exams.filter(event=>!isPast(event) && event.status!=='cancelled')
      .sort((a,b)=>`${a.startsOn} ${a.startsAt || ''}`.localeCompare(`${b.startsOn} ${b.startsAt || ''}`)),
    past:exams.filter(event=>isRecentPastExam(event)).sort(sortDesc),
    allPast:exams.filter(isPast).sort(sortDesc),
  };
}

export function ExamsScreen({onOpenVtop}:{onOpenVtop?:()=>void}={}) {
  const groups=useExamGroups();
  return <div className="space-y-5">
    <div className="workspace-section-heading"><div><p className="workspace-kicker">VTOP</p><h1>Exams</h1></div></div>
    <ExamGroups {...groups} onOpenVtop={onOpenVtop}/>
  </div>;
}

const lines = [
  {id:'vtop',name:'VTOP',what:['exam','exams'],page:'exams'},
  {id:'lms',name:'LMS',what:['assignment','assignments'],page:'assignments'},
  {id:'vitol',name:'VITOL',what:['quiz','quizzes'],page:'quizzes'},
] as const;

function lineStatus(report?: SourceStatusReport) {
  if (report?.status==='auth_required') return 'Signed out. Showing saved data';
  if (!report?.isConfigured) return 'Not connected';
  if (!report.lastSuccessfulSyncAt) return 'Connected, not synced yet';
  return `Synced ${formatRelativeAge(Date.parse(report.lastSuccessfulSyncAt))}`;
}

export function DashboardScreen({onOpenVtop}:{onOpenVtop?:()=>void}={}) {
  const {events,sourceReports,navigateTo,isOffline}=useApp();
  const stops=useMemo(()=>upcomingStops(events),[events]);
  const semester=sourceReports.vtop?.semesters?.find(option=>option.id===sourceReports.vtop?.semesterId);
  const today=new Intl.DateTimeFormat('en-IN',{weekday:'long',day:'numeric',month:'long',timeZone:'Asia/Kolkata'}).format(new Date());
  const next=stops[0];
  const connected=lines.some(({id})=>sourceReports[id]?.isConfigured || sourceReports[id]?.lastSuccessfulSyncAt);
  return <div className="line-home">
    <header className="line-lead">
      <p>{today}{semester?.label ? `, ${semester.label}` : ''}</p>
      <h1>{next ? <>{next.event.title} <em data-line={next.line}>{next.verb} {dayName(next.day)}{next.clock ? ` at ${next.clock}` : ''}</em></>
        : connected ? 'Nothing due ahead' : 'Your map starts here'}</h1>
      {next?.line==='vtop' && next.event.venue && <p className="line-lead-seat"><MapPin size={16} aria-hidden="true"/>{next.event.venue}{next.event.seatNo ? `, seat ${next.event.seatNo}` : ''}{next.event.reportingAt ? `. Report by ${next.event.reportingAt}` : ''}</p>}
    </header>
    {!isOffline && examDataIsStale(stops,sourceReports.vtop?.lastSuccessfulSyncAt) && <div className="line-stale" role="status">
      <span>Exam details were last checked {formatRelativeAge(Date.parse(sourceReports.vtop!.lastSuccessfulSyncAt!))}. Rooms and seats may have changed.</span>
      <Button size="sm" variant="outline" onClick={()=>navigateTo('sources')}>Refresh VTOP</Button>
    </div>}
    <div className="line-columns">
      <section aria-label="What is ahead">
        {stops.length ? <SemesterLine stops={stops}/> : <div className="workspace-panel line-empty">
          <p>{connected ? 'No upcoming exams, assignments or quizzes in your synced portals. New ones appear here after a sync.'
            : 'Connect VTOP, LMS or VITOL and every exam and deadline appears here in order.'}</p>
          {!isOffline && <div className="line-empty-actions">
            <Button onClick={()=>navigateTo('sources')}>{connected ? 'Check connections' : 'Connect a portal'}</Button>
            {!connected && onOpenVtop && <Button variant="outline" onClick={onOpenVtop}>Sign in with VTOP here</Button>}
          </div>}
        </div>}
      </section>
      <aside aria-label="Portals" className="line-legend">
        {lines.map(({id,name,what,page})=>{
          const count=stops.filter(stop=>stop.line===id).length;
          return <button type="button" key={id} data-line={id} onClick={()=>navigateTo(page)}>
            <i aria-hidden="true"/>
            <span><strong>{name}</strong><small>{lineStatus(sourceReports[id])}</small></span>
            <span className="line-count"><b>{count}</b> {what[count===1?0:1]}</span>
          </button>;
        })}
        <button type="button" className="workspace-text-link" onClick={()=>navigateTo('calendar')}>Open calendar <ArrowRight size={15} aria-hidden="true"/></button>
      </aside>
    </div>
  </div>;
}
