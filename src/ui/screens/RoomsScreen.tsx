import React, {useId, useState} from 'react';
import classroomBuddy from '../assets/classroom-buddy.jpg';
import {ChevronRight, Link2, Plus} from 'lucide-react';
import {initials} from '../courses.js';
import {useApp} from '../context/AppContext.js';
import {Go} from '../components/Go.js';
import {Modal} from '../components/Modal.js';
import {Button} from '../components/Button.js';

export function RoomsScreen() {
  const {rooms, classroomsLoading, classroomAction, navigateTo, isOffline} = useApp();
  const [busy, setBusy] = useState(false);
  const [dialog, setDialog] = useState<'create' | 'join' | null>(null);
  const creating = dialog === 'create';
  const nameId = useId();
  const codeId = useId();
  const inviteId = useId();

  async function submit(event: React.FormEvent<HTMLFormElement>, type: 'create' | 'join') {
    event.preventDefault();
    const values = new FormData(event.currentTarget);
    setBusy(true);
    try {
      const code = String(values.get('invite') ?? '').trim();
      let token = code;
      try {
        const parsed = new URL(code);
        token = parsed.searchParams.get('join') ?? code;
      } catch {
        // Raw invite token (not a full URL).
      }
      const result = await classroomAction(type === 'join' ? {type, token} : {
        type, name: String(values.get('name') ?? ''), courseCode: String(values.get('courseCode') ?? ''),
      });
      if (result?.roomId) {
        setDialog(null);
        navigateTo('room-detail', {roomId: result.roomId});
      }
    } finally {
      setBusy(false);
    }
  }

  return <div className="page">
    <header className="page-head">
      <div>
        <h1>Classrooms</h1>
        <p>Shared deadlines and reminders.</p>
      </div>
      <div className="actions">
        <Button type="button" disabled={isOffline} onClick={() => setDialog('create')}
          leftIcon={<Plus size={16} aria-hidden="true"/>}>Create group</Button>
        <Button type="button" variant="outline" disabled={isOffline} onClick={() => setDialog('join')}
          leftIcon={<Link2 size={16} aria-hidden="true"/>}>Join group</Button>
      </div>
    </header>

    <section className="section" aria-labelledby="rooms-list-title">
      <h2 id="rooms-list-title">Your class groups</h2>
      {classroomsLoading && (
        <div className="grid gap-2.5" aria-busy="true">
          <p className="sr-only" role="status">Loading classrooms…</p>
          <div className="skeleton h-12" aria-hidden="true"/>
          <div className="skeleton h-12" aria-hidden="true"/>
        </div>
      )}
      {!classroomsLoading && !rooms.length && (
        <div className="card u-rooms-empty">
          <div className="classroom-tips-portrait">
            <img src={classroomBuddy} alt="Happy golden retriever smiling at you" width={590} height={428} decoding="async"/>
          </div>
          <div className="classroom-tips-copy">
          <p>Create a group or join with an invite.</p>
          <ol className="u-step-tiles" aria-label="Classroom tips">
            <li><span className="u-step-num" aria-hidden="true">1</span><span>Create a group or join one.</span></li>
            <li><span className="u-step-num" aria-hidden="true">2</span><span>Share the invite with your class.</span></li>
            <li><span className="u-step-num" aria-hidden="true">3</span><span>Add deadlines everyone can see.</span></li>
          </ol>
          </div>
        </div>
      )}
      {rooms.length > 0 && <ul className="p-list">
        {rooms.map((room, index) => (
          <li key={room.id}>
            <Go className="p-item" to="room-detail" params={{roomId: room.id}}>
              <span className="p-mono" data-shade={index % 6} aria-hidden="true">{initials(room.name, room.courseCode).slice(0, 3)}</span>
              <span className="p-main">
                <strong>{room.name}</strong>
                <span>{room.memberCount} {room.memberCount === 1 ? 'member' : 'members'}{room.courseCode ? `, ${room.courseCode}` : ''}</span>
              </span>
              <ChevronRight className="p-go" size={18} aria-hidden="true"/>
            </Go>
          </li>
        ))}
      </ul>}
    </section>

    <Modal isOpen={dialog !== null} onClose={() => { if (!busy) setDialog(null); }} closeDisabled={busy} title={creating ? 'Create a class group' : 'Join a class group'}>
      {dialog && <form key={dialog} className="grid gap-4" onSubmit={event => void submit(event, dialog)}>
        {creating ? <>
          <div className="field">
            <label htmlFor={nameId}>Class group name</label>
            <input id={nameId} className="input" name="name" required maxLength={80}/>
          </div>
          <div className="field">
            <label htmlFor={codeId}>Course code (optional)</label>
            <input id={codeId} className="input" name="courseCode" maxLength={20}/>
          </div>
        </> : <div className="field">
          <label htmlFor={inviteId}>Invite link or code</label>
          <input id={inviteId} className="input" name="invite" required maxLength={400}/>
        </div>}
        <Button type="submit" className="justify-self-start" isLoading={busy}>{creating ? 'Create group' : 'Join group'}</Button>
      </form>}
    </Modal>
  </div>;
}
