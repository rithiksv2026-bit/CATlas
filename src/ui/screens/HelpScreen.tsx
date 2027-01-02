import React from 'react';
import {Button} from '../components/Button.js';
import {officialVtopUrl} from '../vtop.js';

const topics = [
  ['sync', 'Sign in and sync'],
  ['academics', 'Courses, exams, and deadlines'],
  ['calendar', 'Add a personal event'],
  ['classrooms', 'Class groups and reminders'],
] as const;

export function HelpScreen({onStartTutorial}: {onStartTutorial?: () => void}) {
  return <div className="page" style={{maxWidth: 760, marginInline: 0}}>
    <header className="page-head">
      <div>
        <h1>Help</h1>
        <p>Step-by-step guides for CATlas.</p>
      </div>
      {onStartTutorial && <Button onClick={onStartTutorial}>Start tutorial</Button>}
    </header>

    <nav className="actions" aria-label="Help topics">
      {topics.map(([id, label]) => (
        <a key={id} className="btn" data-variant="outline" data-size="sm" href={'#help-' + id}>{label}</a>
      ))}
    </nav>

    <section className="section" id="help-sync" aria-labelledby="help-sync-title">
      <h2 id="help-sync-title">Sign in and sync</h2>
      <ol className="steps">
        <li>On a laptop, open <strong>Sources</strong> and add <strong>CATlas Connect</strong>. The extension can fill in your saved VTOP sign-in, you always type the CAPTCHA yourself, and it never submits the VTOP form. Then choose <strong>Show phone code</strong> to open the same schedule on your phone.</li>
        <li>Without a laptop, connect VTOP, LMS, or VITOL in <strong>Sources</strong>. You can remember your VTOP sign-in encrypted on this device, and protect it with an optional PIN in <strong>Settings</strong>.</li>
        <li>Press <strong>Sync</strong> in the sidebar (at the top right on phones) to sync everything at once. Use the arrow beside it to sync a single portal.</li>
        <li>Open CATlas online before you go offline so your last saved schedule stays on this device. Reconnect and press <strong>Sync</strong> for the latest from VIT. On a shared device, sign out while online to clear the saved copy.</li>
        <li>Keep using CATlas while it syncs. Once it finishes, CATlas confirms which portal synced. Open <strong>Sources</strong> to see the last successful sync time.</li>
      </ol>
      <div className="grid gap-3 pt-2">
        <details>
          <summary className="small font-medium">What if a sync fails?</summary>
          <p className="muted small prose mt-1.5">Check the portal’s message in <strong>Sources</strong>. When you see <strong>Sign in to VTOP</strong>, VTOP has ended your session. Sign in again and type the CAPTCHA shown.</p>
        </details>
        <details>
          <summary className="small font-medium">What if the CAPTCHA won’t load?</summary>
          <p className="muted small prose mt-1.5">VTOP sometimes shows Google reCAPTCHA instead of a picture. That check only works on VTOP’s own page, so use <strong>CATlas Connect</strong> on a laptop, or try again later. LMS and VITOL can be connected without VTOP. You can also <a className="link" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">open official VTOP</a>.</p>
        </details>
        <details>
          <summary className="small font-medium">How do I turn on calendar alerts?</summary>
          <p className="muted small prose mt-1.5">Open <strong>Settings</strong> and turn on <strong>Calendar alerts in Notifications</strong>. Upcoming items and changed class reminders will appear in <strong>Notifications</strong>.</p>
        </details>
      </div>
    </section>

    <section className="section" id="help-academics" aria-labelledby="help-academics-title">
      <h2 id="help-academics-title">Courses, exams, and deadlines</h2>
      <ul className="rows">
        <li className="py-2.5 prose muted">
          <strong className="text-[var(--ink)]">Courses</strong> shows your weekly timetable, teachers, and rooms from VTOP.
        </li>
        <li className="py-2.5 border-t border-[var(--line)] prose muted">
          <strong className="text-[var(--ink)]">Exams</strong> shows CAT and FAT dates, with rooms and seats when VTOP publishes them. Open any exam to use its revision list.
        </li>
        <li className="py-2.5 border-t border-[var(--line)] prose muted">
          <strong className="text-[var(--ink)]">Deadlines</strong> puts LMS assignments and VITOL quizzes on one page. CATlas shows LMS and VITOL work only when your VTOP timetable confirms the teacher; otherwise CATlas asks you once on the Deadlines page.
        </li>
      </ul>
    </section>

    <section className="section" id="help-calendar" aria-labelledby="help-calendar-title">
      <h2 id="help-calendar-title">Add a personal event</h2>
      <ol className="steps">
        <li>Open <strong>Calendar</strong>, choose a date, then click <strong>Add event</strong>.</li>
        <li>Keep <strong>Personal calendar</strong> selected. Enter a title and date. Add a time or notes if needed.</li>
        <li>Click <strong>Save to calendar</strong>. Only you can see your personal event.</li>
        <li>To change the date or details, select the event’s date and click <strong>Edit</strong> next to its name.</li>
      </ol>
    </section>

    <section className="section" id="help-classrooms" aria-labelledby="help-classrooms-title">
      <h2 id="help-classrooms-title">Class groups and reminders</h2>
      <ol className="steps">
        <li>Open <strong>Classrooms</strong> under More on phones or in the sidebar on laptops.</li>
        <li>Choose <strong>Create group</strong> and give it a name, or open an invite link and sign in to join an existing group.</li>
        <li>In your group, choose <strong>Share invite</strong> to copy the link or show its QR code.</li>
        <li>To add a reminder, enter its title and date on the group page. Leaders and helpers can click <strong>Publish reminder</strong> to add it to everyone’s calendar. Members can <strong>Submit suggestion</strong> for approval.</li>
        <li>Leaders and helpers can click <strong>Edit</strong> next to a shared reminder to reschedule it for the group.</li>
      </ol>
      <details className="pt-2">
        <summary className="small font-medium">Manage helpers or delete a group</summary>
        <p className="muted small prose mt-1.5">As leader, under <strong>Members</strong> choose <strong>Make helper</strong> to let someone publish reminders and review suggestions. To permanently delete the group and its shared reminders, under <strong>Group settings</strong> choose <strong>Delete class group</strong> and type the group’s exact name.</p>
      </details>
    </section>
  </div>;
}
