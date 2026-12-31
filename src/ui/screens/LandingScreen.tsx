import React, {useState} from 'react';
import {ArrowRight} from 'lucide-react';
import {Button} from '../components/Button.js';
import {connectInstalled, inAndroidApp} from '../connect.js';

const route = [
  {line: 'vitol', when: 'Tomorrow, 9:00 pm', title: 'Week 6 quiz closes', detail: 'India Studies'},
  {line: 'lms', when: 'Friday, 11:59 pm', title: 'Digital Assignment 2 is due', detail: 'Operating Systems'},
  {line: 'vtop', when: 'Monday, 9:30 am', title: 'CAT 1 starts', detail: 'AB1 204, seat 41'},
] as const;

export function LandingScreen({onOpenLogin, onStart, onLinkCode, installButton}: {
  onOpenLogin: () => void; onStart: () => Promise<void>; onLinkCode: () => void; installButton?: React.ReactNode;
}) {
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const app = inAndroidApp();
  const invited = new URLSearchParams(window.location.search).has('join');
  const start = async () => { setStarting(true); setFailed(false); try { await onStart(); } catch { setFailed(true); } finally { setStarting(false); } };
  return <div className="landing">
    <section className="landing-lead">
      <h1>Every exam and deadline, on one line.</h1>
      <p>CATlas reads VTOP, LMS and VITOL and puts what is next in order: the date, the room, the seat. For VIT Chennai students.</p>
      {invited && <p className="workspace-note">Connect first, then CATlas opens the class group from your invite.</p>}
      <div className="landing-actions">
        <Button size="lg" isLoading={starting} disabled={starting} onClick={() => void start()} rightIcon={<ArrowRight size={18} aria-hidden="true"/>}>{app ? 'Sync my schedule' : connectInstalled() ? 'Connect with the extension' : 'Get started'}</Button>
        {!app && <Button size="lg" variant="outline" onClick={onOpenLogin}>Sign in with VTOP</Button>}
      </div>
      {failed && <p role="alert" className="connect-error">CATlas could not start. Check your connection and try again.</p>}
      <p className="landing-links">
        <button type="button" className="workspace-text-link" onClick={onLinkCode}>I have a code from my laptop</button>
        {installButton}
      </p>
    </section>
    <ol className="landing-map" aria-label="Example of a week in CATlas">
      {route.map(({line, when, title, detail}) => <li key={title} data-line={line}><i aria-hidden="true"/><span>{when}</span><strong>{title}</strong><small>{detail}</small></li>)}
      <li className="landing-you"><img src="/icons/catlas-atlas-192.png" width="40" height="40" alt=""/><strong>Your semester</strong></li>
    </ol>
    <section className="landing-facts" aria-label="How CATlas works">
      <div data-line="vtop"><h2>You sign in on VIT's page</h2><p>{app ? 'CATlas opens the real VTOP sign-in page and reads your schedule after you are in. It never sees your password.' : "The laptop extension works with VTOP's reCAPTCHA because you complete it yourself, on the real page."}</p></div>
      <div data-line="lms"><h2>Each portal stands alone</h2><p>If VTOP is down, LMS and VITOL still update, and your saved schedule stays readable offline.</p></div>
      <div data-line="vitol"><h2>{app ? 'Reminders on this phone' : 'Your phone gets the same map'}</h2><p>{app ? '' : 'Get the Android app, or scan one code on your laptop. '}Reminders arrive before exams, assignments and quiz closings.</p></div>
    </section>
  </div>;
}
