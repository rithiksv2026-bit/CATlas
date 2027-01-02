import React, {useState} from 'react';
import {ChevronDown, ClipboardCheck, ClipboardList, ListChecks} from 'lucide-react';
import {Button} from '../components/Button.js';
import {ConnectPanel} from '../components/ConnectPanel.js';
import {Modal} from '../components/Modal.js';
import {PasswordInput} from '../components/PasswordInput.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, formatIstTime, formatRelativeAge} from '../format.js';
import {connectPortal, signIns, useSignIns} from '../savedSignIns.js';
import type {SourceStatusReport} from '../types.js';

type Portal = 'vtop' | 'lms' | 'vitol';
const PORTAL_ICON: Record<Portal, typeof ClipboardList> = {vtop: ClipboardList, lms: ClipboardCheck, vitol: ListChecks};
const INTERNAL_PORTAL_DIAGNOSTICS = /VTOP account discovery is required|Some course or calendar details|Using the current and next month|no confirmed VTOP semester match|could not be refreshed|VTOP timetable unavailable|Sync again to continue reading|Source not connected/i;

function state(report: SourceStatusReport | undefined, ready: boolean): [string, 'ok' | 'warn' | 'bad' | 'info' | undefined] {
  if (report?.status === 'auth_required') return ['Signed out', 'warn'];
  if (report?.lastErrorCode === 'RATE_LIMITED') return ['Waiting for the portal', 'warn'];
  if (report?.lastErrorCode === 'ACCESS_DENIED') return ['Access denied', 'bad'];
  if (report?.status === 'degraded') return report.isConfigured && report.lastErrorMessage?.startsWith('Connected; partial sync:') ? ['Partly synced', 'warn'] : ['Needs attention', 'bad'];
  if (report?.status === 'live_synced') return ['Synced', 'ok'];
  return report?.status === 'connected' || ready ? ['Ready to sync', 'info'] : ['Not connected', undefined];
}

/** The account that VTOP publishes was tried, and the portal said that its password is wrong. */
const passwordRefused = (report?: SourceStatusReport) => !report?.isConfigured && /rejected the account credentials/.test(report?.lastErrorMessage ?? '');

function CourseCheck({report}: {report?: SourceStatusReport}) {
  if (!report?.courseMapping?.length) return null;
  const labels = {matched: 'Matched by course and teacher', course_only: 'Course matches, teacher not confirmed', no_registration: 'Not on your timetable', instructor_missing: 'No teacher named', instructor_mismatch_or_ambiguous: 'A different teacher or section'};
  const matched = report.courseMapping.filter(course => course.state === 'matched').length;
  return <details><summary className="small">How {report.courseMapping.length} portal courses compare with VTOP: {matched} matched</summary>
    <ul className="rows mt-2">{report.courseMapping.map((course, index) => <li key={index} className="py-1.5 small">
      <span className="font-semibold">{course.title}</span><p className="muted">{labels[course.state]}{course.instructors.length ? `, ${course.instructors.join(' and ')}` : ''}</p>
    </li>)}</ul></details>;
}

function ConnectDialog({portal, onClose, onDone}: {portal: 'lms' | 'vitol'; onClose: () => void; onDone: (message: string) => void}) {
  const {currentUser, refreshData} = useApp();
  const {status, change} = useSignIns();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const name = portal.toUpperCase(), workspace = !!currentUser?.workspace;
  const username = workspace ? currentUser?.portalId ?? '' : currentUser?.studentId ?? '';
  const canSave = !!status && status.state !== 'locked';
  const submit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const login = {username: String(data.get('username') ?? ''), password: String(data.get('password') ?? ''), host: portal === 'vitol' ? `${data.get('site')}.vit.ac.in` : 'lms.vit.ac.in'};
    setBusy(true); setError('');
    const result = await connectPortal(portal, login, workspace);
    if (!result.ok) { setBusy(false); setError(result.refused ? `${name} did not accept that password. Check it, or reset it on ${name} and enter the new one.` : result.message || `${name} is unavailable. Try again.`); return; }
    if (data.get('remember')) await change(vault => vault.save(portal, {...login, owner: currentUser?.studentId})).catch(() => {});
    await refreshData();
    onDone(`${name} connected.${portal === 'vitol' ? ' Sync it to read your quizzes.' : ''}`);
  };
  return <Modal isOpen onClose={onClose} closeDisabled={busy} title={`Connect ${name}`}>
    <form onSubmit={submit} className="grid gap-4">
      <p className="small muted">Your password is never kept on our servers.</p>
      <div className="field"><label htmlFor="portal-username">Username</label>
        <input id="portal-username" name="username" className="input" autoComplete="username" {...(workspace ? {defaultValue: username, required: true, maxLength: 80, autoCapitalize: 'none', spellCheck: false} : {value: username, readOnly: true})}/></div>
      {portal === 'vitol' && <div className="field"><label htmlFor="portal-site">VITOL address</label>
        <select id="portal-site" name="site" className="input" defaultValue="vitolcc">{['vitolcc', 'vitolcc1', 'vitolcc2'].map(site => <option key={site} value={site}>{site}.vit.ac.in</option>)}</select></div>}
      <div className="field"><label htmlFor="portal-password">{name} password</label><PasswordInput id="portal-password" name="password" required autoComplete="current-password"/></div>
      {canSave && <label className="flex items-start gap-3"><input type="checkbox" className="tick" name="remember" defaultChecked/><span>Remember on this device<span className="block small muted">Encrypted here, so you stay signed in.</span></span></label>}
      {error && <p role="alert" className="field-error">{error}</p>}
      <Button type="submit" className="justify-self-start" isLoading={busy}>Connect {name}</Button>
    </form>
  </Modal>;
}

function PublishedAccounts({onClose, onDone}: {onClose: () => void; onDone: (message: string) => void}) {
  const {refreshData} = useApp();
  const [accounts, setAccounts] = useState<Array<{label: string; host: string}>>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const post = async (path: string, body: object) => {
    const response = await fetch(path, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}).catch(() => null);
    const data = await response?.json().catch(() => null);
    if (!response?.ok || !data?.success) throw new Error(data?.message || 'VTOP could not be reached. Try again.');
    return data;
  };
  React.useEffect(() => { void post('/api/sources/vitol/published-accounts', {}).then(data => setAccounts(data.accounts || []), reason => setError(reason.message)); }, []);
  const connect = async (account: {label: string; host: string}) => {
    setBusy(true); setError('');
    try { await post('/api/sources/vitol/connect-published', account); await refreshData(); onDone('VITOL connected. Sync it to read your quizzes.'); }
    catch (reason) { setError((reason as Error).message); setBusy(false); }
  };
  return <Modal isOpen onClose={onClose} closeDisabled={busy} title="VITOL accounts from VTOP">
    <p className="small muted">Choose this semester's account.</p>
    {!accounts && !error && <div className="grid gap-2 mt-4" role="status" aria-busy="true"><span className="sr-only">Reading your VTOP accounts…</span><div className="skeleton h-12"/><div className="skeleton h-12"/></div>}
    {accounts?.length === 0 && <p className="mt-4">VTOP has not published a VITOL account for you.</p>}
    <ul className="rows mt-3">{accounts?.map(account => <li key={account.label + account.host} className="row" style={{gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center'}}>
      <div><p className="row-title">{account.label}</p><p className="row-sub">{account.host}</p></div>
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void connect(account)}>Use this</Button></li>)}</ul>
    {error && <p role="alert" className="field-error mt-3">{error}</p>}
  </Modal>;
}

export function SourcesScreen({onOpenVtop}: {onOpenVtop: (syncAll?: boolean) => void}) {
  const {sourceReports, syncSource, disconnectSource, dailySync, setDailySync, isOffline, syncJob, syncInProgress, currentUser} = useApp();
  const [savingDaily, setSavingDaily] = useState(false);
  const [disconnecting, setDisconnecting] = useState<Portal | null>(null);
  const [dialog, setDialog] = useState<'lms' | 'vitol' | 'published' | null>(null);
  const [message, setMessage] = useState('');
  const vtop = sourceReports.vtop, vtopSignedOut = vtop?.status === 'auth_required';
  const canSyncVtop = !vtopSignedOut && (vtop?.isConfigured ?? !!currentUser?.vtopConnected);
  const blocked = isOffline || !!syncJob || syncInProgress || disconnecting !== null;
  const done = (text: string) => { setDialog(null); setMessage(text); };
  const disconnect = async (portal: Portal) => {
    setDisconnecting(portal);
    try { if (await disconnectSource(portal)) await signIns().remove(portal).catch(() => {}); } finally { setDisconnecting(null); }
  };
  const disconnectButton = (portal: Portal) => sourceReports[portal]?.isConfigured && <Button size="sm" variant="ghost" isLoading={disconnecting === portal} disabled={blocked} aria-label={`Disconnect ${portal.toUpperCase()}`} onClick={() => void disconnect(portal)}>Disconnect</Button>;
  const portalRow = (portal: Portal, primary: React.ReactNode, opts?: React.ReactNode) => {
    const name = portal.toUpperCase(), report = sourceReports[portal], [label, tone] = state(report, portal === 'vtop' && canSyncVtop);
    const Icon = PORTAL_ICON[portal];
    const running = syncJob && (syncJob.source === portal || syncJob.source === 'all');
    const wait = report?.retryAfterAt && report.retryAfterAt > Date.now() ? formatIstTime(new Date(report.retryAfterAt).toISOString()) : undefined;
    const note = passwordRefused(report) ? `${name} did not accept the password, so it has probably changed. Enter the right one, or reset it on ${name}. CATlas will use the new one from now on.`
      : report?.status === 'auth_required' ? `${name} signed you out.`
      : report?.lastErrorMessage && !INTERNAL_PORTAL_DIAGNOSTICS.test(report.lastErrorMessage) && report.status !== 'live_synced' ? report.lastErrorMessage : undefined;
    return <li key={portal}>
      <section aria-label={`${name} source`} className="u-source-row">
        <span className="p-icon" data-line={portal}><Icon size={20} aria-hidden="true"/></span>
        <div className="u-source-main">
          <h2>{name}</h2>
          <div className="u-source-meta">
            <span className="tag" data-tone={running ? 'info' : tone}>{running ? syncJob!.status === 'running' ? 'Syncing…' : 'Sync queued' : label}</span>
            {report?.lastSuccessfulSyncAt && <span>{formatRelativeAge(Date.parse(report.lastSuccessfulSyncAt))}</span>}
          </div>
          {note && !running && <p role="status" className="u-source-note">{note}</p>}
          {wait && <p role="status" className="u-source-wait">{name} asked CATlas to wait until {wait}.</p>}
        </div>
        <div className="u-source-primary">{primary}</div>
        {opts && <details className="u-options">
          <summary>Options<ChevronDown className="u-chevron" size={15} aria-hidden="true"/></summary>
          <div className="u-options-body">{opts}</div>
        </details>}
      </section>
    </li>;
  };
  const other = (portal: 'lms' | 'vitol') => {
    const connected = !!sourceReports[portal]?.isConfigured, known = connected || sourceReports[portal]?.status === 'auth_required';
    const signIn = <Button size="sm" variant={known ? 'ghost' : 'outline'} disabled={blocked} onClick={() => { setMessage(''); setDialog(portal); }}>{connected ? 'Change sign-in' : `Connect ${portal.toUpperCase()}`}</Button>;
    const published = portal === 'vitol' && canSyncVtop && <Button size="sm" variant="ghost" disabled={blocked} onClick={() => { setMessage(''); setDialog('published'); }}>Use VTOP's account</Button>;
    const refused = passwordRefused(sourceReports[portal]);
    const primary = refused ? <Button size="sm" variant="outline" disabled={blocked} onClick={() => { setMessage(''); setDialog(portal); }}>Enter password</Button> : known ? <Button size="sm" variant="outline" disabled={blocked} onClick={() => void syncSource(portal)}>Sync {portal.toUpperCase()}</Button> : signIn;
    const opts = (known || published) ? <>
      {known && !refused && signIn}
      {published}
      {disconnectButton(portal)}
      {(!!sourceReports[portal]?.calendarVerifiedAt || !!sourceReports[portal]?.courseMapping?.length) && (
        <div className="u-options-meta">
          {sourceReports[portal]?.calendarVerifiedAt && <p>Your {portal.toUpperCase()} calendar was read {formatIstDateTime(sourceReports[portal]!.calendarVerifiedAt)}.</p>}
          <CourseCheck report={sourceReports[portal]}/>
        </div>
      )}
    </> : undefined;
    return portalRow(portal, primary, opts);
  };
  return <div className="page">
    <header><h1>Sources</h1></header>
    {message && <p role="status" className="notice" data-tone="ok">{message}</p>}
    <ul className="p-list">
      {portalRow('vtop', <>
        <Button size="sm" variant="outline" disabled={blocked} onClick={canSyncVtop ? () => void syncSource('vtop') : () => onOpenVtop()}>{canSyncVtop ? 'Sync VTOP' : vtopSignedOut ? 'Sign in to VTOP' : 'Connect VTOP'}</Button>
        {canSyncVtop && vtop?.lastErrorCode === 'SESSION_UNVERIFIED' && <Button size="sm" variant="outline" disabled={blocked} onClick={() => onOpenVtop()}>Sign in to VTOP</Button>}
      </>, (!!vtop?.semesters?.length || vtop?.isConfigured) ? <>
        {!!vtop.semesters?.length && <div className="field"><label htmlFor="semester">Semester</label>
          <select id="semester" className="input" value={vtop.semesterId || ''} disabled={!canSyncVtop || blocked} onChange={event => { if (event.target.value) void syncSource('vtop', event.target.value); }}>
            <option value="" disabled>Choose a semester to sync</option>
            {vtop.semesters.map(semester => <option key={semester.id} value={semester.id}>{semester.label || semester.id}</option>)}
          </select></div>}
        {disconnectButton('vtop')}
      </> : undefined)}
      {other('lms')}
      {other('vitol')}
    </ul>
    {dailySync?.available && <section className="band" aria-label="Daily sync">
      <div className="band-head">
        <h2 id="daily-sync-title">Sync by itself</h2>
        <p>Once a day, when you first open CATlas.</p>
      </div>
      <div className="band-body">
        <div className="card">
          <div className="u-switch-row">
            <span className="muted" aria-hidden="true">{dailySync.enabled ? 'On' : 'Off'}</span>
            <input type="checkbox" role="switch" className="switch" aria-labelledby="daily-sync-title" checked={dailySync.enabled} disabled={savingDaily} onChange={async event => {
              setSavingDaily(true);
              try { await setDailySync(event.target.checked); } finally { setSavingDaily(false); }
            }}/>
          </div>
        </div>
      </div>
    </section>}
    <ConnectPanel/>
    {dialog === 'published' ? <PublishedAccounts onClose={() => setDialog(null)} onDone={done}/> : dialog && <ConnectDialog portal={dialog} onClose={() => setDialog(null)} onDone={done}/>}
  </div>;
}
