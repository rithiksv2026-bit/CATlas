import React, {useState} from 'react';
import {ClipboardCheck, ClipboardList, ListChecks} from 'lucide-react';
import {VaultError, type Portal} from '../../vault/credentialVault.js';
import {Button} from '../components/Button.js';
import {ExamPushSettings} from '../components/ExamPushSettings.js';
import {PinUnlock} from '../components/PinUnlock.js';
import {useApp} from '../context/AppContext.js';
import {useSignIns} from '../savedSignIns.js';

const PORTAL_ICON: Record<Portal, typeof ClipboardList> = {vtop: ClipboardList, lms: ClipboardCheck, vitol: ListChecks};

function SavedSignIns() {
  const {status, change} = useSignIns();
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (work: Parameters<typeof change>[0]) => {
    setBusy(true); setError('');
    try { await change(work); return true; }
    catch (reason) { setError(reason instanceof VaultError ? reason.message : 'Could not change your saved sign-ins. Try again.'); return false; }
    finally { setBusy(false); }
  };
  const choosePin = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget), pin = String(data.get('pin') ?? '');
    if (pin !== data.get('again')) { setError('The two PINs are different.'); return; }
    if (await run(vault => vault.setPin(pin))) setChoosing(false);
  };
  const saved = Object.entries(status?.saved ?? {}) as Array<[Portal, {username: string}]>;
  return <section className="band" aria-labelledby="settings-signins">
    <div className="band-head">
      <h2 id="settings-signins">Saved sign-ins</h2>
      <p>Encrypted on this device, never on our servers.</p>
    </div>
    <div className="band-body">
      {status === null ? <div className="card"><p className="muted">This browser cannot keep sign-ins, so CATlas asks for them each time.</p></div>
        : status?.state === 'empty' ? <div className="card"><p className="muted">Nothing saved yet.</p></div>
        : status?.state === 'locked' ? <div className="card u-card-stack"><PinUnlock/><Button className="justify-self-start" size="sm" variant="danger" disabled={busy} onClick={() => void run(vault => vault.clear())}>Forgot the PIN? Remove everything saved</Button></div>
        : status && <>
          <ul className="p-list">{saved.map(([portal, login]) => {
            const Icon = PORTAL_ICON[portal];
            return <li key={portal} className="p-item u-static-item u-connect-row">
              <span className="p-icon" data-line={portal}><Icon size={20} aria-hidden="true"/></span>
              <span className="p-main"><strong>{portal.toUpperCase()}</strong><span className="num">{login.username}</span></span>
              <span className="p-end"><Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove the ${portal.toUpperCase()} sign-in`} onClick={() => void run(vault => vault.remove(portal))}>Remove</Button></span>
            </li>;
          })}</ul>
          <div className="card u-card-stack">
            <div className="u-switch-row">
              <div><h3>PIN lock</h3><p>{status.pin ? 'Asked each time you open CATlas.' : 'Stops others on this device signing in as you.'}</p></div>
              {status.pin ? <div className="actions"><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(vault => vault.lock())}>Lock now</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(vault => vault.removePin())}>Remove PIN</Button></div>
                : !choosing && <Button size="sm" variant="outline" onClick={() => setChoosing(true)}>Set a PIN</Button>}
            </div>
            {choosing && !status.pin && <form className="grid gap-4 u-divider" onSubmit={choosePin}>
              <div className="field-row">
                <div className="field"><label htmlFor="new-pin">New PIN, 6 to 12 digits</label><input id="new-pin" name="pin" className="input" type="password" inputMode="numeric" pattern="[0-9]{6,12}" title="6 to 12 digits" autoComplete="off" required/></div>
                <div className="field"><label htmlFor="new-pin-again">Type it again</label><input id="new-pin-again" name="again" className="input" type="password" inputMode="numeric" autoComplete="off" required/></div>
              </div>
              <div className="actions"><Button type="submit" size="sm" isLoading={busy}>Save PIN</Button><Button size="sm" type="button" variant="ghost" onClick={() => setChoosing(false)}>Cancel</Button></div>
            </form>}
          </div>
        </>}
      {error && <p role="alert" className="field-error">{error}</p>}
    </div>
  </section>;
}

export function SettingsScreen({installButton}: {installButton?: React.ReactNode}) {
  const {logout, plannerAlertsEnabled, setPlannerAlerts} = useApp();
  const {status, change} = useSignIns();
  const [signingOut, setSigningOut] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const signOut = async (forget: boolean) => {
    setSigningOut(true);
    try { if (forget) await change(vault => vault.clear()).catch(() => {}); await logout(); } finally { setSigningOut(false); }
  };
  return <div className="page">
    <h1>Settings</h1>
    <SavedSignIns/>
    <section className="band" aria-labelledby="settings-alerts">
      <div className="band-head">
        <h2 id="settings-alerts">Alerts</h2>
        <p>For anything due within 24 hours.</p>
      </div>
      <div className="band-body">
        <div className="card">
          <div className="u-switch-row">
            <div><h3 id="planner-alerts">Calendar alerts in Notifications</h3></div>
            <input type="checkbox" role="switch" className="switch" aria-labelledby="planner-alerts" checked={plannerAlertsEnabled} disabled={savingAlerts} onChange={async event => {
              const enabled = event.target.checked;
              setSavingAlerts(true);
              try { await setPlannerAlerts(enabled); } finally { setSavingAlerts(false); }
            }}/>
          </div>
        </div>
      </div>
    </section>
    <ExamPushSettings/>
    {installButton && <section className="band" aria-labelledby="settings-app">
      <div className="band-head">
        <h2 id="settings-app">CATlas app</h2>
        <p>Opens from your home screen or desktop, in its own window.</p>
      </div>
      <div className="band-body"><div className="card u-app-card">
        <img src="/icons/catlas-eye.svg" width="56" height="56" alt=""/>
        <p><strong>Free, for phone and computer</strong><span>Shows your last schedule even without internet.</span></p>
        {installButton}
      </div></div>
    </section>}
    <section className="band" aria-labelledby="settings-signout">
      <div className="band-head">
        <h2 id="settings-signout">This browser</h2>
      </div>
      <div className="band-body">
        <div className="card">
          <div className="actions">
            <Button variant="outline" isLoading={signingOut} onClick={() => void signOut(false)}>Sign out of this browser</Button>
            {status && status.state !== 'empty' && <Button variant="danger" disabled={signingOut} onClick={() => void signOut(true)}>Sign out and remove saved sign-ins</Button>}
          </div>
        </div>
      </div>
    </section>
  </div>;
}
