import React from 'react';
import {ChevronDown} from 'lucide-react';
import {Button} from '../components/Button.js';
import {officialVtopUrl} from '../vtop.js';

const TOPICS: ReadonlyArray<[string, React.ReactNode]> = [
  ['How do I sync?', 'CATlas syncs once a day, when you first open it. Press Sync for more. VTOP asks for its CAPTCHA when your session has ended; LMS and VITOL follow by themselves.'],
  ['The VTOP CAPTCHA takes a while', <>VTOP does not always offer a CAPTCHA that works in CATlas, so CATlas keeps loading until it does. If it does not come, sign in on <a className="link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">VTOP's own page</a> from your phone with the CATlas bookmark in Sources, or sync LMS and VITOL without it.</>],
  ['How do I download the app?', 'Press Download app in the menu or in Settings. On iPhone, open CATlas in Safari, tap Share, then Add to Home Screen.'],
  ['Can I use it offline?', 'Yes. Your last schedule stays on this device until you sign out.'],
  ['Why is a course missing?', 'CATlas shows LMS and VITOL work only for teachers on your VTOP timetable. If it is unsure, it asks you once under Exams & deadlines (called Upcoming on phones).'],
  ['How do I add my own event?', 'Open Calendar, choose a date and press Add event. Only you can see it.'],
  ['How do class groups work?', 'Create a group under Classrooms and share its invite. Leaders and helpers publish reminders; members can suggest them.'],
  ['How do I delete a class group?', 'Open the group, then Group settings, then Delete class group. Only its leader can.'],
];

export function HelpScreen({onStartTutorial}: {onStartTutorial?: () => void}) {
  return <div className="page">
    <header className="page-head"><div><h1>Help</h1></div>
      {onStartTutorial && <Button variant="outline" onClick={onStartTutorial}>Start tutorial</Button>}
    </header>
    <div className="u-faq">
      {TOPICS.map(([question, answer]) => <details key={question}>
        <summary><span>{question}</span><ChevronDown className="u-chevron" size={18} aria-hidden="true"/></summary>
        <p className="muted prose">{answer}</p>
      </details>)}
    </div>
  </div>;
}
