import React from 'react';
import {ArrowLeft} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Go} from '../components/Go.js';
import {PlannerEventForm} from '../components/PlannerEventForm.js';
import {Button} from '../components/Button.js';

const istDate = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
});

export function NewDeadlineScreen() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo} = useApp();
  const room = rooms.find(item => item.id === selectedRoomId);
  if (!room) return <div className="page">
    <div className="empty">
      <h1>Class reminder</h1>
      <p role="status">{classroomsLoading ? 'Loading class group…' : 'Choose a class group first.'}</p>
      <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
    </div>
  </div>;
  const close = () => navigateTo('room-detail', {roomId: room.id});
  return <div className="page" style={{maxWidth: 640, marginInline: 0}}>
    <Go className="link justify-self-start" to="room-detail" params={{roomId: room.id}}>
      <ArrowLeft size={16} aria-hidden="true"/>{room.name}
    </Go>
    <header className="page-head">
      <h1>{room.userRole === 'member' ? 'Suggest a class reminder' : 'Add a class reminder'}</h1>
    </header>
    <section className="panel">
      <PlannerEventForm key={room.id} date={istDate.format(new Date())} roomId={room.id} onSaved={close}/>
    </section>
  </div>;
}
