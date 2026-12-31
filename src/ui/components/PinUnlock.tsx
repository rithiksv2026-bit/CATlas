import React, {useState} from 'react';
import {VaultError} from '../../vault/credentialVault.js';
import {useSignIns} from '../savedSignIns.js';
import {Button} from './Button.js';

/** Opens the saved sign-ins with the student's PIN. */
export function PinUnlock({onUnlocked}: {onUnlocked?: () => void}) {
  const {change} = useSignIns();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  return <form className="section" onSubmit={async event => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true); setError('');
    try { await change(vault => vault.unlock(String(new FormData(form).get('pin') ?? ''))); onUnlocked?.(); }
    catch (reason) { setError(reason instanceof VaultError ? reason.message : 'Could not open your saved sign-ins.'); form.reset(); }
    finally { setBusy(false); }
  }}>
    <div className="field">
      <label htmlFor="vault-pin">PIN for your saved sign-ins</label>
      <div className="flex gap-2">
        <input id="vault-pin" className="input" name="pin" type="password" inputMode="numeric" autoComplete="off" required maxLength={12} aria-invalid={!!error || undefined} aria-describedby={error ? 'vault-pin-error' : undefined}/>
        <Button type="submit" isLoading={busy}>Unlock</Button>
      </div>
      {error && <p id="vault-pin-error" role="alert" className="field-error">{error}</p>}
    </div>
  </form>;
}
