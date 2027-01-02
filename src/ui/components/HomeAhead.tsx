import React from 'react';
import {useApp} from '../context/AppContext.js';
import {clock, examName} from '../courses.js';
import {formatRelativeAge} from '../format.js';
import {dayDistance, istDay, type Stop} from '../timeline.js';
import type {AcademicCalendarEntry, SourceStatusReport} from '../types.js';
import {Go} from './Go.js';
import {timeLeft} from './Phone.js';

const dateOf = (day: string) => new Date(`${day}T12:00:00+05:30`).toLocaleDateString('en-IN', {weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata'});
const checked = (name: string, report?: SourceStatusReport) => report?.status === 'auth_required' ? `${name} signed you out`
  : report?.lastSuccessfulSyncAt ? `${name} checked ${formatRelativeAge(Date.parse(report.lastSuccessfulSyncAt))}` : `${name} is not connected`;

/** Sundays are listed as holidays too, but they are not worth counting down to. */
export function nextHoliday(entries: AcademicCalendarEntry[], today = istDay(Date.now())) {
  return entries.filter(entry => entry.type === 'holiday' && entry.date >= today && new Date(`${entry.date}T12:00:00Z`).getUTCDay() !== 0)
    .sort((a, b) => a.date.localeCompare(b.date))[0];
}

function Card({line, to, label, left, title, foot}: {line: string; to: 'exams' | 'deadlines' | 'calendar'; label: string; left?: [string, string]; title: string; foot: string}) {
  return <li><Go className="ahead-card" data-line={line} data-empty={!left || undefined} to={to}>
    <span className="ahead-label">{label}</span>
    {left && <span className="ahead-left">{left[0] && <b>{left[0]}</b>} {left[1]}</span>}
    <strong>{title}</strong><span className="ahead-foot">{foot}</span>
  </Go></li>;
}

/** The next exam, the next deadline and the next holiday. Each says so when there is none. `above` is already the headline of the page. */
export function HomeAhead({stops, above}: {stops: Stop[]; above?: Stop}) {
  const {sourceReports, academicCalendar = []} = useApp();
  const exam = stops.find(stop => stop.line === 'vtop'), work = stops.find(stop => stop.line !== 'vtop'), holiday = nextHoliday(academicCalendar);
  const away = holiday && dayDistance(holiday.date);
  return <ul className="ahead" aria-label="What is next">
    {exam && exam === above ? null : exam ? <Card line="vtop" to="exams" label="Next exam" left={timeLeft(exam)} title={exam.event.courseTitle || exam.event.title}
      foot={[examName(exam.event), dateOf(exam.day), clock(exam.event.startsAt), exam.event.venue].filter(Boolean).join(', ')}/>
      : <Card line="vtop" to="exams" label="Next exam" title="No exams published" foot={checked('VTOP', sourceReports.vtop)}/>}
    {work && work === above ? null : work ? <Card line={work.line} to="deadlines" label="Next deadline" left={timeLeft(work)} title={work.event.title}
      foot={[work.event.courseTitle || work.event.courseCode, dateOf(work.day), work.clock].filter(Boolean).join(', ')}/>
      : <Card line="lms" to="deadlines" label="Next deadline" title="Nothing due" foot={checked('LMS', sourceReports.lms)}/>}
    {holiday && <Card line="room" to="calendar" label="Next holiday" left={away ? [String(away), away === 1 ? 'day' : 'days'] : ['', 'Today']} title={holiday.title} foot={dateOf(holiday.date)}/>}
  </ul>;
}
