import React, {useState} from 'react';
import {Button} from '../components/Button.js';
import {Runway} from '../components/Runway.js';
import eye from '../assets/cat-eye.webp';
import eyeTall from '../assets/cat-eye-tall.webp';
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

const UPLOADS = [['File', 'Module 3 slides', 'Operating Systems'], ['Assignment', 'Digital Assignment 2', 'Computer Networks'], ['Link', 'Recorded lecture, Tuesday', 'Discrete Mathematics']] as const;

export function LandingScreen({onOpenLogin, onStart, onLinkCode, installButton}: {
  onOpenLogin: () => void; onStart: () => Promise<boolean>; onLinkCode: () => void; installButton?: React.ReactNode;
}) {
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [now] = useState(Date.now);
  const invited = new URLSearchParams(window.location.search).has('join');
  const start = async () => { setStarting(true); setFailed(false); try { setFailed(!await onStart()); } finally { setStarting(false); } };
  return <div className="landing">
    <section className="hero ink">
      <picture><source media="(max-width: 700px)" srcSet={eyeTall}/><img className="hero-eye" src={eye} alt="" width="2048" height="1152" fetchPriority="high"/></picture>
      <div className="hero-copy">
        <h1>Eyes on your semester</h1>
        <div className="hero-row">
          <p>CATlas watches VTOP, LMS and VITOL. It tells you when an exam, a deadline or a new upload from your teachers appears.</p>
          <div className="actions">
            <Button size="lg" onClick={onOpenLogin}>Sign in with VTOP</Button>
            <Button size="lg" variant="outline" isLoading={starting} onClick={() => void start()}>{connectInstalled() ? 'Connect with the extension' : 'Start without VTOP'}</Button>
          </div>
        </div>
        {invited && <p>Connect first, then CATlas opens the class group from your invite.</p>}
        {failed && <p role="alert" className="field-error">CATlas could not start right now. Check your connection and try again in a minute.</p>}
      </div>
    </section>
    <div className="landing-body">
      <section className="beat" aria-labelledby="uploads-title">
        <div><h2 id="uploads-title">Your teacher uploads it. You hear about it.</h2>
          <p>Notes, slides, assignments and quizzes show up here after the next sync, already sorted by course. Turn on reminders and your phone tells you too.</p></div>
        <ul className="sheets" aria-label="Example uploads">{UPLOADS.map(([type, title, course]) => <li key={title}><div className="sheet">
          <span className="sheet-type">{type}</span><strong>{title}</strong><span className="sheet-foot">{course}</span></div></li>)}</ul>
      </section>
      <section className="beat-wide" aria-labelledby="fortnight-title">
        <div className="beat"><h2 id="fortnight-title">Two weeks at a glance</h2><p>Solid blocks are exams, with their room and seat. Light ones are assignments and quizzes. These are examples.</p></div>
        <div inert><Runway stops={upcomingStops(example(now), now)} now={now}/></div>
      </section>
      <section className="beat-list" aria-label="How CATlas works">
        {([['Only your courses', 'LMS and VITOL list courses you do not take. CATlas checks every teacher against your VTOP timetable and asks you once when it is unsure.'],
          ['Your sign-in is remembered', 'Your ID and password can be saved on your own device, encrypted. After that you only type the CAPTCHA. They are never stored on a CATlas server.'],
          ['Ready before the exam', 'Each exam has a revision list for its modules, and your schedule opens without a connection.']] as const).map(([title, text]) =>
          <div key={title} className="beat"><h2>{title}</h2><p>{text}</p></div>)}
      </section>
      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <button type="button" className="link" onClick={onLinkCode}>I have a code from my laptop</button>
        {installButton}
      </div>
    </div>
  </div>;
}
