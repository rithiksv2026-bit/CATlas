import React, {useId, useState} from 'react';
import {Button} from './Button.js';
import {Modal} from './Modal.js';

/** Redeem a one-time code from another device. A scanned code still waits for a tap, so a link alone can never switch accounts. */
export function LinkPhoneModal({open, initialCode, replacing, onClose, onLinked}: {
  open: boolean; initialCode: string; replacing: boolean; onClose: () => void; onLinked: () => Promise<void>;
}) {
  const [code, setCode] = useState(initialCode);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeId = useId();
  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/v1/companion/link', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({code})});
      const data = await response.json().catch(() => null) as {success?: boolean; message?: string} | null;
      if (!response.ok || !data?.success) { setError(data?.message ?? 'That code did not work. Try again.'); return; }
      await onLinked();
      onClose();
    } catch { setError('CATlas is not reachable. Check your connection and try again.'); }
    finally { setBusy(false); }
  };
  return <Modal isOpen={open} onClose={onClose} closeDisabled={busy} title="Open your schedule here" maxWidth="sm">
    <form className="grid gap-4" onSubmit={submit}>
      <p className="small muted">On your laptop, open Sources in CATlas and choose Show phone code. {replacing && 'This replaces the schedule that is open on this device now.'}</p>
      <div className="field">
        <label htmlFor={codeId}>Code</label>
        <input id={codeId} className="input" value={code} onChange={event => setCode(event.target.value)} autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={14} placeholder="XXXXX-XXXXX" required/>
      </div>
      {error && <p role="alert" className="field-error">{error}</p>}
      <Button type="submit" className="justify-self-start" isLoading={busy} disabled={busy || !code.trim()}>Open schedule</Button>
    </form>
  </Modal>;
}
