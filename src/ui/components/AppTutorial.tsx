import React, {useEffect, useRef} from 'react';
import {CalendarDays, CircleHelp, RefreshCw, Users} from 'lucide-react';
import {Button} from './Button.js';

export const TUTORIAL_KEY = 'catalyst-tutorial-seen';

export const tutorialSteps = [
  {
    id: 'sync', title: 'Sync your university data', icon: RefreshCw,
    description: <>Press <strong>Sync</strong> in the sidebar (top right on phones) to sync everything at once, or use the arrow beside it for one portal. You can remember your VTOP sign-in encrypted on this device, with an optional PIN in <strong>Settings</strong>.</>,
  },
  {
    id: 'calendar', title: 'Plan your week', icon: CalendarDays,
    description: <>Check <strong>Exams &amp; deadlines</strong> (called <strong>Upcoming</strong> on phones) for exam dates, revision lists, and confirmed LMS and VITOL work, and <strong>Courses</strong> for your weekly timetable. Open <strong>Calendar</strong> in the main bar and choose <strong>Add event</strong> for personal plans.</>,
  },
  {
    id: 'rooms', title: 'Share class reminders', icon: Users,
    description: <>Open <strong>Classrooms</strong> to create a group, join an invite, or share a reminder. You will find both <strong>Classrooms</strong> and <strong>Calendar</strong> in the main bar on phones and in the sidebar on laptops.</>,
  },
  {
    id: 'help', title: 'Find help any time', icon: CircleHelp,
    description: <>Choose <strong>Help</strong> with the question mark for step-by-step guides on CATlas Connect, <strong>Notifications</strong>, and syncing. You can restart this tour there.</>,
  },
] as const;

export function AppTutorial({step, onStep, onClose, onHelp}: {
  step: number; onStep: (step: number) => void; onClose: () => void; onHelp: () => void;
}) {
  const {title, description} = tutorialSteps[step]!;
  const heading = useRef<HTMLHeadingElement>(null);
  const last = step === tutorialSteps.length - 1;
  useEffect(() => {
    const previous = document.activeElement;
    heading.current?.focus();
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented && !document.querySelector('[aria-modal="true"],dialog[open]')) onClose();
    };
    window.addEventListener('keydown', escape);
    return () => {
      window.removeEventListener('keydown', escape);
      if (previous instanceof HTMLElement && previous.isConnected) previous.focus({preventScroll: true});
    };
  }, [onClose]);

  return <section className="tour" aria-labelledby="app-tutorial-title">
    <div className="flex items-center justify-between gap-3">
      <p className="faint num">Quick tour, {step + 1} of {tutorialSteps.length}</p>
      <button type="button" className="link small" onClick={onClose}>Skip tutorial</button>
    </div>
    <div className="grid gap-1.5" aria-live="polite">
      <h2 id="app-tutorial-title" ref={heading} tabIndex={-1}>{title}</h2>
      <p className="muted small">{description}</p>
    </div>
    <div className="actions justify-end">
      {step > 0 && <Button size="sm" variant="outline" onClick={() => onStep(step - 1)}>Back</Button>}
      <Button size="sm" onClick={last ? onHelp : () => onStep(step + 1)}>
        {last ? 'Open Help' : 'Next'}
      </Button>
    </div>
  </section>;
}
