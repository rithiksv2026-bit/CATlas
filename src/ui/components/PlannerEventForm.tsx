import React, {useId, useState} from 'react';
import type {ClassroomAction, PersonalEvent, PlannerKind} from '../../domain/classrooms.js';
import {useApp} from '../context/AppContext.js';
import {Button} from './Button.js';

export function PlannerEventForm({date, roomId, onSaved, quick = false, existing}: {
  date: string; roomId?: string; onSaved?: (date: string) => void; quick?: boolean; existing?: PersonalEvent;
}) {
  const {rooms, classroomAction} = useApp();
  const [scope, setScope] = useState(roomId ?? '');
  const [saving, setSaving] = useState(false);
  const scopeId = useId();
  const titleId = useId();
  const dateId = useId();
  const timeId = useId();
  const typeId = useId();
  const linkId = useId();
  const notesId = useId();
  const room = rooms.find(item => item.id === scope);
  const suggesting = room?.userRole === 'member';

  async function submit(form: React.FormEvent<HTMLFormElement>) {
    form.preventDefault();
    const element = form.currentTarget;
    const values = new FormData(element);
    const field = (key: string) => String(values.get(key) ?? '');
    const event = {
      title: field('title'), date: field('date'), time: field('time') || undefined,
      kind: field('kind') as PlannerKind, notes: field('notes'), submissionLink: field('link') || undefined,
    };
    setSaving(true);
    try {
      let action: ClassroomAction;
      if (existing) {
        const edit = {event, eventId: existing.id, revision: existing.revision ?? 0};
        action = roomId ? {type: 'edit', roomId, ...edit} : {type: 'personal-edit', ...edit};
      } else {
        action = scope ? {type: 'add', roomId: scope, event} : {type: 'personal-add', event};
      }
      const result = await classroomAction(action);
      if (result) {
        if (quick) element.reset();
        onSaved?.(event.date);
      }
    } finally {
      setSaving(false);
    }
  }

  const extraFields = <>
    <div className="field-row">
      <div className="field">
        <label htmlFor={timeId}>Time in IST (optional)</label>
        <input id={timeId} className="input" name="time" type="time" defaultValue={existing?.time}/>
      </div>
      <div className="field">
        <label htmlFor={typeId}>Type</label>
        <select id={typeId} className="input" name="kind" defaultValue={existing?.kind ?? (roomId ? 'reminder' : 'event')}>
          <option value="event">Event</option><option value="reminder">Reminder</option>
          <option value="deadline">Deadline</option><option value="project">Project</option>
        </select>
      </div>
    </div>
    <div className="field">
      <label htmlFor={linkId}>Link (optional)</label>
      <input id={linkId} className="input" name="link" type="url" placeholder="https://" maxLength={1000} defaultValue={existing?.submissionLink}/>
    </div>
    <div className="field">
      <label htmlFor={notesId}>Notes (optional)</label>
      <textarea id={notesId} className="input" name="notes" maxLength={1000} rows={2} defaultValue={existing?.notes}/>
    </div>
  </>;

  return <form className="grid gap-4" onSubmit={event => void submit(event)}>
    {!roomId && !existing && <div className="field">
      <label htmlFor={scopeId}>Calendar</label>
      <select id={scopeId} className="input" value={scope} onChange={event => setScope(event.target.value)}>
        <option value="">Personal calendar</option>
        {rooms.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
      </select>
    </div>}
    {room && <p className="notice small">{suggesting
      ? 'Your suggestion appears on the class calendar after a leader or helper approves it.'
      : 'Everyone in ' + room.name + ' will see this on their calendar.'}</p>}
    <div className={quick ? 'field-row' : 'grid gap-4'}>
      <div className="field">
        <label htmlFor={titleId}>Title</label>
        <input id={titleId} className="input" name="title" required maxLength={120} defaultValue={existing?.title} placeholder={quick ? 'e.g. Submit project outline' : undefined}/>
      </div>
      <div className="field">
        <label htmlFor={dateId}>Date</label>
        <input id={dateId} className="input" name="date" type="date" required defaultValue={date} min="2000-01-01" max="2099-12-31"/>
      </div>
    </div>
    {quick ? <details>
      <summary className="small font-medium">More options</summary>
      <div className="grid gap-4 mt-3">{extraFields}</div>
    </details> : extraFields}
    <Button type="submit" isLoading={saving} className="justify-self-start">
      {existing ? 'Save changes' : suggesting ? 'Submit suggestion' : quick ? 'Publish reminder' : 'Save to calendar'}
    </Button>
  </form>;
}
