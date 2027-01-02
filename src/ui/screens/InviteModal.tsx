import React, {useEffect, useId, useState} from 'react';
import {ArrowLeft} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {Go} from '../components/Go.js';
import {Button} from '../components/Button.js';

export function InviteModal() {
  const {rooms, selectedRoomId, classroomsLoading, navigateTo} = useApp();
  const room = rooms.find(item => item.id === selectedRoomId);
  const url = room && new URL('/rooms?join=' + encodeURIComponent(room.inviteToken), window.location.origin).href;
  const [qr, setQr] = useState('');
  const [status, setStatus] = useState('');
  const linkId = useId();

  useEffect(() => {
    setQr('');
    setStatus('');
    if (!url) return;
    let active = true;
    void import('qrcode').then(({toDataURL}) => toDataURL(url, {width: 240, margin: 3}))
      .then(image => { if (active) setQr(image); })
      .catch(() => { if (active) setStatus('QR unavailable. You can still copy the invite link.'); });
    return () => { active = false; };
  }, [url]);

  if (!room || !url) return <div className="page">
    <div className="empty">
      <h1>Class invite</h1>
      <p role={classroomsLoading ? 'status' : undefined}>
        {classroomsLoading ? 'Loading class invite…' : 'Open a class group to share its invite.'}
      </p>
      <Button onClick={() => navigateTo('rooms')}>Back to Classrooms</Button>
    </div>
  </div>;

  return <div className="page">
    <Go className="link justify-self-start" to="room-detail" params={{roomId: room.id}}>
      <ArrowLeft size={16} aria-hidden="true"/>{room.name}
    </Go>
    <header className="page-head">
      <div>
        <h1>Share class invite</h1>
        <p>Classmates can scan the QR code or open the link, then sign in to join {room.name}.</p>
      </div>
    </header>
    <section className="card u-invite-card">
      {(qr || !status) && <div className="u-invite-qr">
        {qr
          ? <img width={240} height={240} src={qr} alt={'QR code to join ' + room.name}/>
          : <div className="skeleton rounded-lg" style={{width: 240, height: 240}} aria-hidden="true"/>}
      </div>}
      <div className="u-invite-body">
        <div className="field">
          <label htmlFor={linkId}>Invite link</label>
          <input id={linkId} className="input" value={url} readOnly onFocus={event => event.target.select()}/>
        </div>
        <div className="actions">
          <Button onClick={async () => {
            try { await navigator.clipboard.writeText(url); setStatus('Invite link copied.'); }
            catch { setStatus('Select and copy the invite link above.'); }
          }}>Copy link</Button>
        </div>
        {status && <p className="notice small" role="status">{status}</p>}
      </div>
    </section>
  </div>;
}
