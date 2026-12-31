import React, {useState} from 'react';
import {VaultError, type Portal} from '../../vault/credentialVault.js';
import {Button} from '../components/Button.js';
import {ExamPushSettings} from '../components/ExamPushSettings.js';
import {PinUnlock} from '../components/PinUnlock.js';
import {SourceMark} from '../components/Badge.js';
import {useApp, type ThemeChoice} from '../context/AppContext.js';
import {useSignIns} from '../savedSignIns.js';

const THEMES: Array<[ThemeChoice, string]> = [['system', 'System'], ['light', 'Light'], ['dark', 'Dark']];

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
  return <section className="section" aria-labelledby="settings-signins">
    <h2 id="settings-signins">Saved sign-ins</h2>
    {status === null ? <p className="muted">This browser cannot keep sign-ins, so CATlas asks for them each time.</p>
      : status?.state === 'empty' ? <p className="muted">Nothing is saved on this device. Tick "Remember my sign-in" when you sign in to VTOP.</p>
      : status?.state === 'locked' ? <><PinUnlock/><Button className="justify-self-start" size="sm" variant="danger" disabled={busy} onClick={() => void run(vault => vault.clear())}>Forgot the PIN? Remove everything saved</Button></>
      : status && <>
        <ul className="rows">{saved.map(([portal, login]) => <li key={portal} className="flex items-center justify-between gap-4 py-1.5">
          <span className="flex flex-wrap items-baseline gap-x-3"><SourceMark source={portal}/><span className="num">{login.username}</span></span>
          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Remove the ${portal.toUpperCase()} sign-in`} onClick={() => void run(vault => vault.remove(portal))}>Remove</Button>
        </li>)}</ul>
        <div className="setting" style={{borderTop: '1px solid var(--line)'}}>
          <div><h3>PIN lock</h3><p>{status.pin ? 'CATlas asks for your PIN once each time you open it.' : 'Without a PIN, anyone using this browser profile can sign in as you.'}</p></div>
          {status.pin ? <div className="actions"><Button size="sm" variant="outline" disabled={busy} onClick={() => void run(vault => vault.lock())}>Lock now</Button><Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(vault => vault.removePin())}>Remove PIN</Button></div>
            : !choosing && <Button size="sm" variant="outline" onClick={() => setChoosing(true)}>Set a PIN</Button>}
        </div>
        {choosing && !status.pin && <form className="grid gap-4" onSubmit={choosePin}>
          <div className="field-row">
            <div className="field"><label htmlFor="new-pin">New PIN, 6 to 12 digits</label><input id="new-pin" name="pin" className="input" type="password" inputMode="numeric" pattern="[0-9]{6,12}" title="6 to 12 digits" autoComplete="off" required/></div>
            <div className="field"><label htmlFor="new-pin-again">Type it again</label><input id="new-pin-again" name="again" className="input" type="password" inputMode="numeric" autoComplete="off" required/></div>
          </div>
          <div className="actions"><Button type="submit" size="sm" isLoading={busy}>Save PIN</Button><Button size="sm" type="button" variant="ghost" onClick={() => setChoosing(false)}>Cancel</Button></div>
        </form>}
      </>}
    {error && <p role="alert" className="field-error">{error}</p>}
    <p className="faint prose">Sign-ins are encrypted in this browser and never stored on CATlas servers. The CATlas Connect extension keeps its own copy, which you manage in its window. A PIN cannot protect a device that has malware on it.</p>
  </section>;
}

export function SettingsScreen() {
  const {themeChoice, setThemeChoice, logout, plannerAlertsEnabled, setPlannerAlerts} = useApp();
  const {status, change} = useSignIns();
  const [signingOut, setSigningOut] = useState(false);
  const [savingAlerts, setSavingAlerts] = useState(false);
  const signOut = async (forget: boolean) => {
    setSigningOut(true);
    try { if (forget) await change(vault => vault.clear()).catch(() => {}); await logout(); } finally { setSigningOut(false); }
  };
  return <div className="page" style={{maxWidth: 680, marginInline: 0, gap: 44}}>
    <h1>Settings</h1>
    <section aria-labelledby="settings-appearance"><h2 id="settings-appearance">Appearance</h2>
      <div className="setting"><div><h3>Theme</h3><p>System follows your device.</p></div>
        <div className="segmented" role="group" aria-label="Theme">{THEMES.map(([id, name]) => <button key={id} type="button" aria-pressed={themeChoice === id} onClick={() => setThemeChoice(id)}>{name}</button>)}</div></div>
    </section>
    <SavedSignIns/>
    <section aria-labelledby="settings-alerts"><h2 id="settings-alerts">Alerts</h2>
      <div className="setting"><div><h3 id="planner-alerts">Calendar alerts in Notifications</h3><p>Items due within 24 hours, all-day events on their date, and changed class reminders.</p></div>
        <input type="checkbox" role="switch" className="switch" aria-labelledby="planner-alerts" checked={plannerAlertsEnabled} disabled={savingAlerts} onChange={async event => {
          const enabled = event.target.checked;
          setSavingAlerts(true);
          try { await setPlannerAlerts(enabled); } finally { setSavingAlerts(false); }
        }}/></div>
    </section>
    <ExamPushSettings/>
    <section className="section" aria-labelledby="settings-signout"><h2 id="settings-signout">This browser</h2>
      <p className="muted prose">Signing out clears your schedule from this browser. Saved events, study lists and class groups stay in your account.</p>
      <div className="actions">
        <Button variant="outline" isLoading={signingOut} onClick={() => void signOut(false)}>Sign out of this browser</Button>
        {status && status.state !== 'empty' && <Button variant="danger" disabled={signingOut} onClick={() => void signOut(true)}>Sign out and remove saved sign-ins</Button>}
      </div>
    </section>
  </div>;
}
