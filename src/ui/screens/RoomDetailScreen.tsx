import React, {useEffect, useId, useRef, useState} from 'react';
import {ArrowLeft, QrCode, Trash2} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Button} from '../components/Button.js';
import {Go} from '../components/Go.js';
import {PlannerEventForm} from '../components/PlannerEventForm.js';
import {Modal} from '../components/Modal.js';
import {parseUtcDateKey, safeFormatDate, safeHref} from '../format.js';
import type {ClassroomAction, RoomDeadline} from '../../domain/classrooms.js';

const todayInIndia = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});
const shortDateLabel = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'short', timeZone: 'UTC'});
const dayLabel = new Intl.DateTimeFormat('en-IN', {day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC'});
const roleLabels = {cr: 'Leader', moderator: 'Helper', member: 'Member'};
const kindLabels = {event: 'Event', reminder: 'Reminder', deadline: 'Deadline', project: 'Project'};

function ReminderRow({item, children}: {item: RoomDeadline; children?: React.ReactNode}) {
  const date = parseUtcDateKey(item.date);
  const link = safeHref(item.submissionLink);
  const metaParts = [
    kindLabels[item.kind],
    item.time ? `${item.time} IST` : undefined,
    item.postedBy,
  ].filter(Boolean);
  return <li className="row" data-done={item.isCompleted || undefined}>
    <time className="row-time" dateTime={item.date} aria-label={safeFormatDate(date, dayLabel, item.date)}>
      {safeFormatDate(date, shortDateLabel, 'TBD')}
    </time>
    <div className="min-w-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="row-title">{item.title}</span>
        {item.isCompleted && <span className="tag" data-tone="ok">Done</span>}
      </div>
      <p className="row-sub">{metaParts.join(', ')}</p>
      {item.notes && <p className="small muted mt-1">{item.notes}</p>}
      {link && <a className="link small mt-1" href={link} target="_blank" rel="noopener noreferrer">Open link</a>}
    </div>
    {children && <div className="row-side"><div className="actions">{children}</div></div>}
  </li>;
}

export function RoomDetailScreen() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo, classroomAction} = useApp();
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<RoomDeadline | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const deleteDialog = useRef<HTMLDialogElement>(null);
  const reminderPanel = useRef<HTMLElement>(null);
  const confirmId = useId();
  useEffect(() => {
    setEditing(null);
    setConfirmation('');
    setDeleteError('');
    deleteDialog.current?.close();
  }, [selectedRoomId]);
  const room = rooms.find(item => item.id === selectedRoomId);
  const back = <Go className="link justify-self-start only-wide" to="rooms"><ArrowLeft size={16} aria-hidden="true"/>All classrooms</Go>;
  if (!room) return <div className="page">
    {back}
    <div className="empty">
      <h1 role={classroomsLoading ? 'status' : undefined}>{classroomsLoading ? 'Loading class group…' : 'Class group unavailable.'}</h1>
      <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
    </div>
  </div>;

  const canPublish = room.userRole !== 'member';
  const isLeader = room.userRole === 'cr';
  const reminders = room.deadlines.slice().sort((a, b) =>
    a.date.localeCompare(b.date) || (a.time ?? '').localeCompare(b.time ?? ''));
  const subtitle = [
    room.courseCode,
    `${room.memberCount} ${room.memberCount === 1 ? 'member' : 'members'}`,
    roleLabels[room.userRole],
  ].filter(Boolean).join(', ');

  async function update(action: ClassroomAction) {
    setBusy(true);
    try { await classroomAction(action); } finally { setBusy(false); }
  }

  async function deleteGroup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!room || confirmation !== room.name || deleting) return;
    setDeleting(true);
    setDeleteError('');
    try {
      const result = await classroomAction({type: 'delete', roomId: room.id, name: confirmation});
      if (result) {
        deleteDialog.current?.close();
        navigateTo('rooms');
      } else {
        setDeleteError('Could not confirm deletion. Refresh the class list before trying again.');
      }
    } finally {
      setDeleting(false);
    }
  }

  return <div className="page">
    {back}
    <header className="page-head">
      <div>
        <h1>{room.name}</h1>
        <p>{subtitle}</p>
      </div>
      <Button variant="outline" leftIcon={<QrCode size={16} aria-hidden="true"/>}
        onClick={() => navigateTo('invite', {roomId: room.id})}>Share invite</Button>
    </header>

    <div className="split">
      <div className="stack">
        <section className="panel" ref={reminderPanel}>
          <h2>{canPublish ? 'Add a reminder' : 'Suggest a reminder'}</h2>
          <PlannerEventForm key={room.id} date={todayInIndia.format(new Date())} roomId={room.id} quick/>
        </section>

        <section className="section">
          <h2>Class reminders</h2>
          {reminders.length === 0 ? <div className="empty">
            <p>No reminders yet.</p>
            <button type="button" className="link"
              onClick={() => reminderPanel.current?.querySelector<HTMLInputElement>('input[name="title"]')?.focus()}>
              {canPublish ? 'Add the first reminder' : 'Suggest the first reminder'}
            </button>
          </div> : <ul className="rows">
            {reminders.map(item => <ReminderRow key={item.id} item={item}>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => void update({type: 'complete', roomId: room.id, eventId: item.id, completed: !item.isCompleted})}>
                {item.isCompleted ? 'Mark undone' : 'Mark done'}
              </Button>
              {canPublish && <>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={'Edit ' + item.title} onClick={() => setEditing(item)}>Edit</Button>
                <Button size="sm" variant="ghost" disabled={busy} aria-label={'Remove ' + item.title}
                  onClick={() => void update({type: 'remove', roomId: room.id, eventId: item.id})}>Remove</Button>
              </>}
            </ReminderRow>)}
          </ul>}
        </section>

        {room.moderationQueue.length > 0 && <section className="section">
          <h2>Awaiting approval</h2>
          <ul className="rows">{room.moderationQueue.map(item => <ReminderRow key={item.id} item={item}>
            {canPublish && <>
              <Button size="sm" disabled={busy} onClick={() => void update({type: 'approve', roomId: room.id, eventId: item.id})}>Publish</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void update({type: 'remove', roomId: room.id, eventId: item.id})}>Decline</Button>
            </>}
          </ReminderRow>)}</ul>
        </section>}
      </div>

      <aside className="stack" aria-label="Class group management">
        <section className="section">
          <h2>Members</h2>
          <ul className="rows">
            {room.members.map(member => <li key={member.id} className="row" style={{gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center'}}>
              <div>
                <p className="row-title">{member.name}</p>
                <p className="row-sub">{roleLabels[member.role]}</p>
              </div>
              {isLeader && member.role !== 'cr' && <Button size="sm" variant="outline" disabled={busy}
                aria-label={(member.role === 'moderator' ? 'Remove helper role from ' : 'Make helper: ') + member.name}
                onClick={() => void update({type: 'role', roomId: room.id, memberId: member.id, role: member.role === 'moderator' ? 'member' : 'moderator'})}>
                {member.role === 'moderator' ? 'Remove helper' : 'Make helper'}
              </Button>}
            </li>)}
          </ul>
        </section>

        {isLeader && <section className="section">
          <h2>Group settings</h2>
          <Button type="button" variant="danger" size="sm" className="justify-self-start" disabled={busy}
            leftIcon={<Trash2 size={15} aria-hidden="true"/>}
            onClick={() => {
              setConfirmation('');
              setDeleteError('');
              deleteDialog.current?.showModal();
            }}>Delete class group</Button>
        </section>}
      </aside>
    </div>

    <Modal isOpen={!!editing && canPublish} onClose={() => setEditing(null)} title="Edit class reminder">
      {editing && <PlannerEventForm key={editing.id} date={editing.date} roomId={room.id} existing={editing}
        onSaved={() => setEditing(null)}/>}
    </Modal>

    {isLeader && <dialog ref={deleteDialog} className="native-dialog" aria-labelledby="delete-group-heading"
      onCancel={event => { if (deleting) event.preventDefault(); }}>
      <form className="grid gap-4" onSubmit={event => void deleteGroup(event)}>
        <h2 id="delete-group-heading">Delete {room.name}?</h2>
        <p className="muted small">This permanently removes the group and its shared reminders for everyone. The invite link will stop working.</p>
        <div className="field">
          <label htmlFor={confirmId}>Type the exact group name</label>
          <input id={confirmId} className="input" autoComplete="off" value={confirmation} maxLength={80} disabled={deleting}
            onChange={event => setConfirmation(event.target.value)}/>
        </div>
        {deleteError && <p role="alert" className="field-error">{deleteError}</p>}
        <div className="actions">
          <Button type="button" variant="outline" autoFocus disabled={deleting} onClick={() => deleteDialog.current?.close()}>Cancel</Button>
          <Button type="submit" variant="danger" isLoading={deleting} disabled={confirmation !== room.name}>Delete group</Button>
        </div>
      </form>
    </dialog>}
  </div>;
}
