import React, { useEffect, useRef, useState } from 'react';
import { LastSuccessfulSync } from '../components/LastSuccessfulSync.js';
import { ChevronLeft, ChevronRight, Plus, SlidersHorizontal } from 'lucide-react';
import { useApp } from '../context/AppContext.js';
import { safeHref } from '../format.js';
import { SourceMark } from '../components/Badge.js';
import { Button } from '../components/Button.js';
import { Go } from '../components/Go.js';
import { Modal } from '../components/Modal.js';
import { PlannerEventForm } from '../components/PlannerEventForm.js';
import type { PersonalEvent } from '../../domain/classrooms.js';
import { getExamTiming, isVisibleOfficialExam } from '../../domain/examVisibility.js';
import { clock, initials } from '../courses.js';
import { mergeCalendarGroups, type AcademicCalendarEntry, type AcademicCalendarEventType } from '../types.js';

const views = ['Month', 'Week', 'Agenda'] as const;
const sources = [
  ['all', 'All sources'], ['vtop', 'VTOP'], ['academic', 'Academic calendar'], ['lms', 'LMS'],
  ['vitol', 'VITOL'], ['room', 'Classrooms'], ['personal', 'Personal'],
] as const;
const weekdays = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const dayLabel = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
});
const monthLabel = new Intl.DateTimeFormat('en-IN', {timeZone: 'UTC', month: 'long', year: 'numeric'});
const clockLabel = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit'});
const asDate = (key: string) => new Date(key + 'T00:00:00Z');
const keyOf = (date: Date) => date.toISOString().slice(0, 10);
const classEventLabels = {reminder: 'Class reminder', deadline: 'Class deadline', project: 'Class project', event: 'Class event'};
type DayType = AcademicCalendarEventType;
const academicTypeLabels: Record<DayType, string> = {
  holiday: 'Holiday',
  no_instructional: 'No classes',
  instructional: 'Teaching day',
  exam: 'Exam / Assessment',
  other: 'Academic Event',
};
const dayBadgeFull: Record<DayType, string> = {
  holiday: 'Holiday',
  no_instructional: 'No classes',
  instructional: 'Teaching day',
  exam: 'Exam day',
  other: 'Academic Event',
};
const dayTypeLegend: ReadonlyArray<readonly [Exclude<DayType, 'other'>, string]> = [
  ['instructional', 'Teaching day'],
  ['exam', 'Exam day'],
  ['holiday', 'Holiday'],
  ['no_instructional', 'No classes'],
];
const dayTypeWord: Partial<Record<DayType, string>> = {
  instructional: 'Teaching day',
  exam: 'Exam day',
  holiday: 'Holiday',
  no_instructional: 'No classes',
};
const sameAcademicTypeTitle = (type: DayType, title: string) =>
  title === academicTypeLabels[type] ||
  (type === 'instructional' && title === 'Instructional Day') ||
  (type === 'no_instructional' && title === 'No Instructional Day');
const academicTagTone: Record<DayType, 'ok' | 'warn' | 'bad' | 'info' | undefined> = {
  holiday: 'bad',
  no_instructional: undefined,
  instructional: 'ok',
  exam: 'warn',
  other: 'info',
};

function desktopBadgeLabel(dayType: DayType, acalEntries: AcademicCalendarEntry[]): string {
  if (dayType === 'exam') {
    const match = acalEntries.find(e => e.type === 'exam');
    if (match) {
      if (/^(?:cat|fat|lab\s*fat)/i.test(match.title) && match.title.length <= 20) {
        return match.title;
      }
      const examHint = match.detail?.match(/\b(CAT\s*-?\s*(?:II|I|1|2)|LAB\s*FAT|FAT)\b/i);
      if (examHint) return examHint[1]!;
    }
  }
  return dayBadgeFull[dayType];
}

type CalendarItem = {
  id: string; title: string; /** What fits in a day of the grid. */ short?: string; detail?: string; origin: string; date: string; time?: string; label: string;
  roomId?: string; link?: string; notes?: string; past?: boolean;
  academicType?: DayType;
};

export function CalendarScreen({onReconnectVtop}: {onReconnectVtop: () => void}) {
  const {
    events,
    academicCalendar = [],
    academicCalendarGroups = [],
    academicCalendarGroupId = 'ALL',
    academicCalendarByGroup = {},
    loadingAcademicGroup = null,
    selectAcademicCalendarGroup,
    rooms,
    personalEvents = [],
    currentUser,
    sourceReports,
    classroomAction,
    syncJob,
    syncSource,
    isOffline,
    syncInProgress,
  } = useApp();
  const examSync = sourceReports.vtop;
  const syncingExams = !isOffline && (syncJob?.source === 'vtop' || syncJob?.source === 'all');
  const needsReconnect = examSync?.status === 'auth_required';
  const needsConnection = !needsReconnect && !(examSync?.isConfigured ?? currentUser?.vtopConnected);
  const today = istDate.format(new Date());
  const [view, setView] = useState<typeof views[number]>('Month');
  const [source, setSource] = useState<typeof sources[number][0]>('all');
  const [selected, setSelected] = useState(today);
  const [filtering, setFiltering] = useState(false);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<PersonalEvent | null>(null);
  const [removing, setRemoving] = useState<string>();
  const dateGrid = useRef<HTMLElement>(null);
  const dateDetails = useRef<HTMLElement>(null);

  const inspectDate = (date: string, hasEvents: boolean) => {
    setSelected(date);
    if (!hasEvents || !window.matchMedia('(max-width: 860px)').matches) return;
    window.requestAnimationFrame(() => {
      const details = dateDetails.current;
      const navigationTop = document.querySelector('.tabbar')?.getBoundingClientRect().top;
      const visibleBottom = navigationTop ?? document.documentElement.clientHeight;
      if (!details || details.getBoundingClientRect().bottom <= visibleBottom - 8) return;
      details.focus({preventScroll: true});
      details.scrollIntoView({block: 'start'});
    });
  };

  const [year, month, day] = selected.split('-').map(Number) as [number, number, number];
  const dateForDay = (number: number) => new Date(Date.UTC(year, month - 1, number));
  const mondayOffset = (date: Date) => (date.getUTCDay() + 6) % 7;
  const offset = view === 'Week' ? mondayOffset(asDate(selected)) : mondayOffset(dateForDay(1));
  const start = (view === 'Week' ? day : 1) - offset;
  const monthLength = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const cells = Array.from({
    length: view === 'Week' ? 7 : 7 * Math.ceil((monthLength + offset) / 7),
  }, (_, index) => dateForDay(start + index));
  const periodKey = view === 'Week' ? keyOf(cells[0]!) : `${year}-${month}`;
  const movePeriod = (step: number) => {
    setSelected(keyOf(view === 'Week' ? dateForDay(day + step * 7) : new Date(Date.UTC(year, month - 1 + step, 1))));
  };

  const officialEvents: CalendarItem[] = events.filter(event => isVisibleOfficialExam(event)).flatMap(event => {
    const instant = event.dueAt && new Date(event.dueAt);
    const validInstant = instant && Number.isFinite(instant.getTime()) ? instant : undefined;
    // Portal work belongs on the day it is due, even if it opened earlier.
    const due = event.origin !== 'vtop' && validInstant ? validInstant : undefined;
    const date = (due && istDate.format(due)) || event.startsOn || (validInstant && istDate.format(validInstant)) || event.calendarDate;
    if (!date) return [];
    const labelParts = [
      event.courseTitle || event.courseCode || event.origin.toUpperCase(),
      event.calendarDate && !event.dueAt && !event.startsAt ? 'Time not published' : undefined,
    ].filter(Boolean);
    return [{
      id: event.id, title: event.title, origin: event.origin, date,
      short: event.origin === 'vtop' ? `${initials(event.courseTitle, event.courseCode)} ${event.title}` : undefined,
      time: (due && clockLabel.format(due)) || event.startsAt || (validInstant && clockLabel.format(validInstant)),
      label: labelParts.join(', '),
      link: event.origin === 'lms' || event.origin === 'vitol' ? event.submissionUrl : undefined,
      past: ['past', 'completed'].includes(getExamTiming(event) || ''),
    }];
  });
  const classEvents: CalendarItem[] = rooms.flatMap(room => room.deadlines.map(event => ({
    ...event, origin: 'room', label: `${room.name}, ${classEventLabels[event.kind]}`, link: event.submissionLink,
  })));
  const ownEvents: CalendarItem[] = personalEvents.map(event => ({
    ...event, origin: 'personal', label: 'Personal', link: event.submissionLink,
  }));
  const selectedGroupId = academicCalendarGroupId || 'ALL';
  const calendarGroups = mergeCalendarGroups(academicCalendarGroups).filter(g => /^general\b/i.test(g.label));
  const activeGroupId = calendarGroups.some(g => g.id === selectedGroupId) ? selectedGroupId : 'ALL';
  const displayedAcademicEntries =
    academicCalendarByGroup[activeGroupId] ??
    academicCalendar.filter(e => !e.classGroupId || e.classGroupId === activeGroupId);
  const autoLoadTried = useRef(false);
  useEffect(() => {
    const vtopReady = examSync?.status === 'live_synced' || examSync?.status === 'connected';
    if (!vtopReady) {
      autoLoadTried.current = false;
      return;
    }
    if (
      !isOffline &&
      !syncJob &&
      !syncInProgress &&
      !loadingAcademicGroup &&
      displayedAcademicEntries.length === 0 &&
      typeof selectAcademicCalendarGroup === 'function' &&
      !autoLoadTried.current
    ) {
      // One attempt only: a failure changes this effect's dependencies, so retrying here would loop against VTOP.
      autoLoadTried.current = true;
      void selectAcademicCalendarGroup(activeGroupId, true);
    }
  }, [
    isOffline,
    syncJob,
    syncInProgress,
    loadingAcademicGroup,
    displayedAcademicEntries.length,
    examSync?.status,
    activeGroupId,
    selectAcademicCalendarGroup,
  ]);
  const groupLabelById = new Map(calendarGroups.map(g => [g.id, g.label]));
  const academicByDate = new Map<string, AcademicCalendarEntry[]>();
  for (const entry of displayedAcademicEntries) {
    const list = academicByDate.get(entry.date) ?? [];
    list.push(entry);
    academicByDate.set(entry.date, list);
  }
  const academicEvents: CalendarItem[] = displayedAcademicEntries.map(entry => {
    const groupLabel = entry.classGroupId ? groupLabelById.get(entry.classGroupId) : undefined;
    const category = entry.category?.trim();
    const typeLabel = academicTypeLabels[entry.type];
    const showCategory = Boolean(
      category &&
      category.toLowerCase() !== 'general' &&
      !entry.title.toLowerCase().includes(category.toLowerCase()) &&
      !typeLabel.toLowerCase().includes(category.toLowerCase())
    );
    const labelParts = [
      'VTOP Academic Calendar',
      groupLabel,
      `${typeLabel}${showCategory ? ` (${category})` : ''}`,
    ].filter(Boolean);
    return {
      id: entry.id,
      title: entry.title,
      detail: entry.detail,
      origin: 'academic',
      date: entry.date,
      label: labelParts.join(', '),
      academicType: entry.type,
    };
  });
  const byDate = new Map<string, CalendarItem[]>();
  const calendarItems = [...officialEvents, ...classEvents, ...ownEvents, ...academicEvents];
  for (const item of calendarItems) {
    if (source !== 'all' && source !== item.origin) continue;
    const items = byDate.get(item.date) ?? [];
    items.push(item);
    byDate.set(item.date, items);
  }
  const showAcademic = source === 'all' || source === 'academic';
  const showVtop = source === 'all' || source === 'vtop';
  const holidayDates = new Set(
    showAcademic ? displayedAcademicEntries.filter(e => e.type === 'holiday').map(e => e.date) : []
  );
  const dayTypeByDate = new Map<string, DayType>();
  const rankDayType = (next: DayType, prev?: DayType): DayType => {
    const order: Record<DayType, number> = { exam: 5, holiday: 4, no_instructional: 3, other: 2, instructional: 1 };
    return !prev || order[next] > order[prev] ? next : prev;
  };
  if (showAcademic) {
    for (const entry of displayedAcademicEntries) {
      dayTypeByDate.set(entry.date, rankDayType(entry.type, dayTypeByDate.get(entry.date)));
    }
  }
  if (showVtop) {
    for (const exam of officialEvents) {
      if (exam.origin === 'vtop') {
        dayTypeByDate.set(exam.date, rankDayType('exam', dayTypeByDate.get(exam.date)));
      }
    }
  }
  const selectedEvents = byDate.get(selected) ?? [];
  const selectedDayType = dayTypeByDate.get(selected);
  const selectedTypeWord = selectedDayType ? dayTypeWord[selectedDayType] : undefined;
  const verifiedEmpty = sourceReports.vtop?.status === 'live_synced' && sourceReports.vtop.itemsDetected === 0;
  let emptyMessage = view === 'Agenda' ? 'No events match this filter.' : 'No events on this date.';
  if (source === 'all' || source === 'vtop') {
    if (syncingExams) emptyMessage = 'Exam updates will appear when sync finishes.';
    else if (verifiedEmpty) emptyMessage = 'VTOP verified: no examinations published for the selected semester.';
    else if (needsReconnect || needsConnection) emptyMessage = 'No saved VTOP exams on this calendar.';
    else if (examSync?.status !== 'live_synced') emptyMessage = 'No verified exam schedule yet.';
  }

  const shouldShowEventDetail = (event: CalendarItem): boolean => {
    if (!event.detail) return false;
    const trimmed = event.detail.trim();
    if (!trimmed) return false;
    if (event.title.toLowerCase().includes(trimmed.toLowerCase())) return false;
    const unwrapped = trimmed.replace(/^\(\s*|\s*\)$/g, '').trim();
    if (unwrapped && event.title.toLowerCase().includes(unwrapped.toLowerCase())) return false;
    if (event.academicType) {
      const typeLabel = academicTypeLabels[event.academicType].toLowerCase();
      if (trimmed.toLowerCase() === `(${typeLabel})` || unwrapped.toLowerCase() === typeLabel) {
        return false;
      }
    }
    return true;
  };

  const renderEvents = (items: CalendarItem[]) => (
    <ul className="rows">
      {items.map(event => {
        const link = safeHref(event.link);
        const showDetail = shouldShowEventDetail(event);
        const metaParts = [
          event.label,
          event.past ? (event.origin === 'vtop' ? 'Past exam' : 'Past') : undefined,
        ].filter(Boolean);
        return (
          <li key={event.id} className="row" data-line={event.origin} data-event-id={event.id} data-past={event.past || undefined} data-done={event.past || undefined} data-academic-type={event.academicType}>
            <span className="row-time">{event.time ? clock(event.time) : ['vtop', 'lms', 'vitol'].includes(event.origin) ? 'No time yet' : 'All day'}</span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-baseline gap-2">
                {link && !isOffline
                  ? <a className="row-title" href={link} target="_blank" rel="noopener noreferrer">{event.title}</a>
                  : <span className="row-title">{event.title}</span>}
                {showDetail && <span className="small muted">{event.detail}</span>}
                {event.academicType && !sameAcademicTypeTitle(event.academicType, event.title) && <span className="tag" data-tone={academicTagTone[event.academicType]}>{academicTypeLabels[event.academicType]}</span>}
              </div>
              <p className="row-sub">{metaParts.join(', ')}</p>
              {event.notes && <p className="small muted mt-1">{event.notes}</p>}
              {(event.origin === 'vtop' || event.roomId || (event.origin === 'personal' && !isOffline)) && (
                <div className="actions mt-1.5">
                  {event.origin === 'vtop' && (
                    <Go className="link small" to="exam-detail" params={{eventId: event.id}}>Details & seating</Go>
                  )}
                  {event.roomId && (
                    <Go className="link small" to="room-detail" params={{roomId: event.roomId}}>Open group</Go>
                  )}
                  {event.origin === 'personal' && !isOffline && <>
                    <button type="button" className="link small" aria-label={'Edit ' + event.title}
                      onClick={() => setEditing(personalEvents.find(item => item.id === event.id) ?? null)}>Edit</button>
                    <button type="button" className="link small" disabled={!!removing}
                      aria-label={'Remove ' + event.title} onClick={async () => {
                        setRemoving(event.id);
                        try { await classroomAction({type: 'personal-remove', eventId: event.id}); }
                        finally { setRemoving(undefined); }
                      }}>Remove</button>
                  </>}
                </div>
              )}
            </div>
            <div className="row-side"><SourceMark source={event.origin}/></div>
          </li>
        );
      })}
    </ul>
  );

  return (
    <div className="page cal-page">
      <Modal isOpen={adding || !!editing} onClose={() => { setAdding(false); setEditing(null); }}
        title={editing ? 'Edit personal event' : 'Add to calendar'}>
        <PlannerEventForm key={editing?.id ?? 'add'} date={editing?.date ?? selected} existing={editing ?? undefined}
          onSaved={date => { setSelected(date); setSource('all'); setAdding(false); setEditing(null); }}/>
      </Modal>

      <header className="page-head">
        <div>
          <h1>{view === 'Agenda' ? 'Agenda' : monthLabel.format(asDate(selected))}</h1>
        </div>
        <div className="actions cal-head-actions">
          <div className="cal-tools">
            <button type="button" className="icon-btn only-narrow" aria-label="Filter" aria-expanded={filtering} onClick={() => setFiltering(!filtering)}><SlidersHorizontal size={18} className="mx-auto" aria-hidden="true"/></button>
            <Button size="sm" aria-label="Add event" disabled={isOffline} leftIcon={<Plus size={16} aria-hidden="true"/>} onClick={() => setAdding(true)}><span className="only-wide">Add event</span></Button>
          </div>
          {view !== 'Agenda' && (
            <div className="segmented" role="group" aria-label="Change dates">
              <button type="button" aria-label={view === 'Week' ? 'Previous week' : 'Previous month'} onClick={() => movePeriod(-1)}>
                <ChevronLeft size={16} aria-hidden="true"/>
              </button>
              <button type="button" onClick={() => setSelected(today)}>Today</button>
              <button type="button" aria-label={view === 'Week' ? 'Next week' : 'Next month'} onClick={() => movePeriod(1)}>
                <ChevronRight size={16} aria-hidden="true"/>
              </button>
            </div>
          )}
          <div className="segmented" role="group" aria-label="Calendar view">
            {views.map(option => (
              <button key={option} type="button" aria-pressed={view === option} onClick={() => setView(option)}>{option}</button>
            ))}
          </div>
        </div>
      </header>

      {(syncingExams || loadingAcademicGroup || (!isOffline && (needsReconnect || needsConnection || examSync?.lastErrorMessage || examSync?.status === 'degraded'))) && <div className="notice">
        <p role="status">
          {syncingExams
            ? syncJob.status === 'running' ? 'Syncing…' : syncJob.message || 'Waiting to sync…'
            : needsConnection && 'VTOP is not connected.'}
          {!isOffline && !syncingExams && (needsReconnect || examSync?.lastErrorMessage) && <span>
            {(needsReconnect || examSync?.lastErrorCode === 'AUTH_EXPIRED' || examSync?.lastErrorCode === 'SESSION_UNVERIFIED')
              ? <>VTOP signed you out. <LastSuccessfulSync at={examSync?.lastSuccessfulSyncAt}/></>
              : 'Latest sync failed.'}
          </span>}
          {loadingAcademicGroup && (
            <span className="block mt-1 small" style={{color: 'var(--brand)'}}>
              Loading {groupLabelById.get(loadingAcademicGroup) || loadingAcademicGroup}…
            </span>
          )}
        </p>
        {!isOffline && !syncJob && !syncInProgress && (needsReconnect || needsConnection || examSync?.status === 'degraded') && (
          <Button size="sm" variant="outline"
            onClick={needsReconnect || needsConnection ? onReconnectVtop : () => void syncSource('vtop')}>
            {needsReconnect ? 'Sign in to VTOP' : needsConnection ? 'Connect VTOP' : 'Retry VTOP sync'}
          </Button>
        )}
      </div>}

      <div className="cal-filters flex flex-wrap items-center justify-between gap-3" data-open={filtering || undefined}>
        <div className="filters" role="group" aria-label="Filter by source">
          {sources.map(([value, label]) => (
            <button key={value} type="button" data-line={value === 'all' ? undefined : value} aria-pressed={source === value} onClick={() => setSource(value)}>
              {label}
            </button>
          ))}
        </div>
        <select
          id="acal-group-select"
          aria-label="Select academic calendar group"
          className="input"
          style={{width: 'auto', minWidth: 180}}
          value={activeGroupId}
          disabled={Boolean(loadingAcademicGroup || syncInProgress)}
          onChange={e => void selectAcademicCalendarGroup?.(e.target.value)}
        >
          {calendarGroups.map(group => (
            <option key={group.id} value={group.id}>
              {group.label}
            </option>
          ))}
        </select>
      </div>

      {view === 'Agenda' ? (() => {
        // A teaching day with nothing to add is only listed when the academic calendar itself was asked for.
        const plain = (item: CalendarItem) => source !== 'academic' && !item.detail && (item.academicType === 'instructional' || item.academicType === 'no_instructional') && sameAcademicTypeTitle(item.academicType, item.title);
        const listed = (date: string) => byDate.get(date)!.filter(item => !plain(item));
        const sortedDates = [...byDate.keys()].filter(date => listed(date).length > 0).sort();
        const upcomingDates = sortedDates.filter(date => date >= today);
        const earlierDates = sortedDates.filter(date => date < today).reverse();
        return (
          <div key={`${view}-${source}`} className="stack">
            {sortedDates.length === 0 && <div className="empty"><p>{emptyMessage}</p></div>}
            {upcomingDates.length > 0 && (
              <div>
                {upcomingDates.map(date => (
                  <div key={date} className="day">
                    <h2 className="day-name"><time dateTime={date}>{dayLabel.format(asDate(date))}</time></h2>
                    {renderEvents(listed(date))}
                  </div>
                ))}
              </div>
            )}
            {earlierDates.length > 0 && (
              <section className="section" aria-label="Earlier">
                <h2>Earlier</h2>
                <div>
                  {earlierDates.map(date => (
                    <div key={date} className="day">
                      <h3 className="day-name"><time dateTime={date}>{dayLabel.format(asDate(date))}</time></h3>
                      {renderEvents(listed(date))}
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        );
      })() : (
        <div className="cal-stage">
          {dayTypeByDate.size > 0 && (
            <ul className="cal-legend" aria-label="What the colours mean">
              {dayTypeLegend.map(([type, label]) => (
                <li key={type}><span className="cal-swatch" data-day-type={type} aria-hidden="true"/>{label}</li>
              ))}
            </ul>
          )}
          <div className="cal-layout">
            <section ref={dateGrid} className="cal-grid" data-view={view} aria-label={view === 'Week' ? 'Week dates' : 'Month dates'}>
              <div className="cal-head" aria-hidden="true">
                {weekdays.map(weekday => <span key={weekday}>{weekday}</span>)}
              </div>
              <div key={`${view}-${periodKey}-${source}`} className="cal-days">
                {cells.map(date => {
                  const key = keyOf(date);
                  const items = byDate.get(key) ?? [];
                  const isHoliday = holidayDates.has(key);
                  const dayType = dayTypeByDate.get(key);
                  const typeWord = dayType ? dayTypeWord[dayType] : undefined;
                  const acalEntries = (source === 'all' || source === 'academic') ? (academicByDate.get(key) ?? []) : [];
                  const marks = items.filter(ev => ev.origin !== 'academic');
                  // Ordinary teaching days would fill every cell, so the grid names only what is different about a day.
                  const visibleMarks = source === 'academic' ? items : marks.length > 0 ? marks : items.filter(ev => ev.academicType === 'other');
                  const weekend = date.getUTCDay() % 6 === 0;
                  const dayNote = source === 'academic' || !dayType ? undefined
                    : dayType === 'holiday' ? acalEntries.find(entry => entry.type === 'holiday')?.title
                    : dayType === 'exam' && !marks.some(ev => ev.origin === 'vtop') ? desktopBadgeLabel(dayType, acalEntries)
                    : dayType === 'no_instructional' && !weekend ? 'No classes' : undefined;
                  return (
                    <button key={key} type="button" className="cal-cell"
                      aria-label={'Inspect ' + key + (items.length ? ', ' + items.length + (items.length === 1 ? ' event' : ' events') : '') + (typeWord ? ', ' + typeWord : '')}
                      title={dayType ? desktopBadgeLabel(dayType, acalEntries) : undefined}
                      aria-current={key === today ? 'date' : undefined} aria-pressed={key === selected}
                      data-outside-month={date.getUTCMonth() + 1 !== month || undefined}
                      data-holiday={isHoliday || undefined}
                      data-day-type={dayType}
                      aria-controls="cal-date-details" onClick={() => inspectDate(key, items.length > 0)}>
                      <span className="cal-top">
                        <span className="cal-num">{date.getUTCDate()}</span>
                      </span>
                      {dayNote && (
                        <span className="cal-type" data-day-type={dayType} aria-hidden="true">
                          {dayNote}
                        </span>
                      )}
                      {visibleMarks.length > 0 && (
                        <span className="cal-marks" aria-hidden="true">
                          {visibleMarks.slice(0, view === 'Week' ? 8 : 3).map(event => (
                            <span className="cal-mark" key={event.id} title={event.title}
                              data-line={event.origin} data-past={event.past || undefined}>
                              {event.short ?? event.title}
                            </span>
                          ))}
                          {visibleMarks.length > (view === 'Week' ? 8 : 3) && <span className="cal-more">{'+' + (visibleMarks.length - (view === 'Week' ? 8 : 3))}</span>}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>

            <section ref={dateDetails} id="cal-date-details" className="section" tabIndex={-1} aria-label="Selected date">
              <div className="section-head">
                <div>
                  <h2><time dateTime={selected}>{dayLabel.format(asDate(selected))}</time></h2>
                  {selectedDayType && selectedTypeWord && (
                    <p className="cal-selected-type">
                      <span className="cal-swatch" data-day-type={selectedDayType} aria-hidden="true"/>
                      {selectedTypeWord}
                    </p>
                  )}
                </div>
                {selectedEvents.length > 0 && <span className="faint num">{selectedEvents.length} {selectedEvents.length === 1 ? 'event' : 'events'}</span>}
              </div>
              {selectedEvents.length ? renderEvents(selectedEvents) : <div className="empty"><p>{emptyMessage}</p></div>}
              <button className="link small narrow-link justify-self-start" type="button" onClick={() => {
                const target = dateGrid.current?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
                target?.focus({preventScroll: true});
                target?.scrollIntoView({block: 'center'});
              }}>Back to dates</button>
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
