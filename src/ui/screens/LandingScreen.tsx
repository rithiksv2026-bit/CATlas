import React, {useState} from 'react';
import {Button} from '../components/Button.js';
import {Runway} from '../components/Runway.js';
import {connectInstalled} from '../connect.js';
import {istDay, upcomingStops} from '../timeline.js';
import type {CanonicalEvent} from '../types.js';

/** A made-up fortnight for the preview, always relative to today. */
function example(now: number): CanonicalEvent[] {
  const day = (offset: number) => istDay(now + offset * 86_400_000);
  const due = (offset: number) => new Date(`${day(offset)}T23:59:00+05:30`).toISOString();
  return [
    {origin: 'vitol', title: 'Week 6 quiz', courseTitle: 'Discrete Mathematics', dueAt: due(1)},
    {origin: 'lms', title: 'Digital Assignment 2', courseTitle: 'Operating Systems', dueAt: due(3)},
    {origin: 'vtop', kind: 'cat', title: 'CAT 1', courseTitle: 'Operating Systems', startsOn: day(5), startsAt: '09:30'},
    {origin: 'vtop', kind: 'cat', title: 'CAT 1', courseTitle: 'Discrete Mathematics', startsOn: day(6), startsAt: '14:00'},
    {origin: 'lms', title: 'Lab record', courseTitle: 'Computer Networks', dueAt: due(6)},
    {origin: 'vtop', kind: 'cat', title: 'CAT 1', courseTitle: 'Computer Networks', startsOn: day(8), startsAt: '09:30'},
    {origin: 'vitol', title: 'Week 7 quiz', courseTitle: 'Technical English', dueAt: due(10)},
    {origin: 'lms', title: 'Digital Assignment 3', courseTitle: 'Technical English', dueAt: due(12)},
  ].map((event, index) => ({id: `example-${index}`, courseCode: '', ...event}) as unknown as CanonicalEvent);
}

export function LandingScreen({onOpenLogin, onStart, onLinkCode, installButton}: {
  onOpenLogin: () => void; onStart: () => Promise<boolean>; onLinkCode: () => void; installButton?: React.ReactNode;
}) {
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now] = useState(Date.now);
  const invited = new URLSearchParams(window.location.search).has('join');
  const start = async () => { setStarting(true); setFailed(false); try { setFailed(!await onStart()); } finally { setStarting(false); } };
  return <div className="page" style={{gap: 56, paddingTop: 'clamp(12px, 6vh, 72px)'}}>
    <section className="grid gap-6 justify-items-start">
      <h1 className="lead" style={{fontSize: 'clamp(2.25rem, 1.3rem + 3.6vw, 4rem)', maxWidth: '19ch'}}>Your semester at VIT, two weeks at a time</h1>
      <p className="lead-sub" style={{marginTop: 0, fontSize: '1.125rem'}}>CATlas reads VTOP, LMS and VITOL and keeps only what your own timetable confirms: every exam with its room and seat, every assignment, every quiz. You type one CAPTCHA.</p>
      {invited && <p className="notice">Connect first, then CATlas opens the class group from your invite.</p>}
      <div className="actions">
        <Button size="lg" onClick={onOpenLogin}>Sign in with VTOP</Button>
        <Button size="lg" variant="outline" isLoading={starting} onClick={() => void start()}>{connectInstalled() ? 'Connect with the extension' : 'Start without VTOP'}</Button>
      </div>
      {failed && <p role="alert" className="field-error">CATlas could not start right now. Check your connection and try again in a minute.</p>}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <button type="button" className="link" onClick={onLinkCode}>I have a code from my laptop</button>
        {installButton}
      </div>
    </section>
    <figure className="m-0 grid gap-3">
      <div inert><Runway stops={upcomingStops(example(now), now)} now={now}/></div>
      <figcaption className="faint">An example fortnight. Solid blocks are exams, light ones are assignments and quizzes.</figcaption>
    </figure>
    <section className="grid gap-x-12 gap-y-8 md:grid-cols-3" aria-label="How CATlas works">
      <div className="section"><h2>Only your courses</h2><p className="muted">LMS and VITOL are full of courses you do not take. CATlas checks each teacher against your VTOP timetable and asks you once when it is unsure.</p></div>
      <div className="section"><h2>Your password stays with you</h2><p className="muted">Your sign-in is encrypted on your own device and is never stored on a CATlas server. You can add a PIN.</p></div>
      <div className="section"><h2>Ready before the exam</h2><p className="muted">Each exam has a revision list for its modules. Reminders reach your phone, and your schedule opens without a connection.</p></div>
    </section>
  </div>;
}
