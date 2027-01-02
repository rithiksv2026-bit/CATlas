import React, {useState} from 'react';
import {Button} from '../components/Button.js';
import {ConnectPanel} from '../components/ConnectPanel.js';
import {Modal} from '../components/Modal.js';
import {PasswordInput} from '../components/PasswordInput.js';
import {SourceMark} from '../components/Badge.js';
import {useApp} from '../context/AppContext.js';
import {formatIstDateTime, formatIstTime, formatRelativeAge} from '../format.js';
import {connectPortal, signIns, useSignIns} from '../savedSignIns.js';
import type {SourceStatusReport} from '../types.js';

type Portal = 'vtop' | 'lms' | 'vitol';
const INTERNAL_PORTAL_DIAGNOSTICS = /VTOP account discovery is required|Some course or calendar details|Using the current and next month|no confirmed VTOP semester match|could not be refreshed|VTOP timetable unavailable|Sync again to continue reading|Source not connected/i;

function state(report: SourceStatusReport | undefined, ready: boolean): [string, 'ok' | 'warn' | 'bad' | 'info' | undefined] {
  if (report?.status === 'auth_required') return ['Signed out', 'warn'];
  if (report?.lastErrorCode === 'RATE_LIMITED') return ['Waiting for the portal', 'warn'];
  if (report?.lastErrorCode === 'ACCESS_DENIED') return ['Access denied', 'bad'];
  if (report?.status === 'degraded') return report.isConfigured && report.lastErrorMessage?.startsWith('Connected; partial sync:') ? ['Partly synced', 'warn'] : ['Needs attention', 'bad'];
  if (report?.status === 'live_synced') return ['Synced', 'ok'];
  return report?.status === 'connected' || ready ? ['Ready to sync', 'info'] : ['Not connected', undefined];
}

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
    if (!result.ok) { setBusy(false); setError(result.message || `${name} is unavailable. Try again.`); return; }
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
  const section = (portal: Portal, children: React.ReactNode) => {
    const name = portal.toUpperCase(), report = sourceReports[portal], [label, tone] = state(report, portal === 'vtop' && canSyncVtop);
    const running = syncJob && (syncJob.source === portal || syncJob.source === 'all');
    const wait = report?.retryAfterAt && report.retryAfterAt > Date.now() ? formatIstTime(new Date(report.retryAfterAt).toISOString()) : undefined;
    const note = report?.status === 'auth_required' ? `${name} signed you out.`
      : report?.lastErrorMessage && !INTERNAL_PORTAL_DIAGNOSTICS.test(report.lastErrorMessage) && report.status !== 'live_synced' ? report.lastErrorMessage : undefined;
    return <section aria-label={`${name} source`} className="panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1"><h2 className="flex flex-wrap items-center gap-2.5"><SourceMark source={portal}/><span className="tag" data-tone={running ? 'info' : tone}>{running ? syncJob!.status === 'running' ? 'Syncing…' : 'Sync queued' : label}</span></h2></div>
        {report?.lastSuccessfulSyncAt && <p className="faint">{formatRelativeAge(Date.parse(report.lastSuccessfulSyncAt))}</p>}
      </div>
      {note && !running && <p role="status" className="small" style={{color: 'var(--warn)'}}>{note}</p>}
      {wait && <p role="status" className="small muted">{name} asked CATlas to wait until {wait}.</p>}
      {children}
    </section>;
  };
  const disconnectButton = (portal: Portal) => sourceReports[portal]?.isConfigured && <Button size="sm" variant="ghost" isLoading={disconnecting === portal} disabled={blocked} aria-label={`Disconnect ${portal.toUpperCase()}`} onClick={() => void disconnect(portal)}>Disconnect</Button>;
  const options = (children: React.ReactNode) => <details className="options"><summary>Options</summary><div className="options-body">{children}</div></details>;
  const other = (portal: 'lms' | 'vitol') => {
    const connected = !!sourceReports[portal]?.isConfigured, known = connected || sourceReports[portal]?.status === 'auth_required';
    const signIn = <Button size="sm" variant={known ? 'ghost' : 'outline'} disabled={blocked} onClick={() => { setMessage(''); setDialog(portal); }}>{connected ? 'Change sign-in' : `Connect ${portal.toUpperCase()}`}</Button>;
    const published = portal === 'vitol' && canSyncVtop && <Button size="sm" variant="ghost" disabled={blocked} onClick={() => { setMessage(''); setDialog('published'); }}>Use VTOP's account</Button>;
    return section(portal, <div className="actions">
      {known ? <Button size="sm" variant="outline" disabled={blocked} onClick={() => void syncSource(portal)}>Sync {portal.toUpperCase()}</Button> : signIn}
      {(known || published) && options(<>{known && signIn}{published}{disconnectButton(portal)}<div className="grid w-full gap-2">{sourceReports[portal]?.calendarVerifiedAt && <p className="faint">Your {portal.toUpperCase()} calendar was read {formatIstDateTime(sourceReports[portal]!.calendarVerifiedAt)}.</p>}<CourseCheck report={sourceReports[portal]}/></div></>)}
    </div>);
  };
  return <div className="page" style={{maxWidth: 760, marginInline: 0}}>
    <header><h1>Sources</h1></header>
    {message && <p role="status" className="notice" data-tone="ok">{message}</p>}
    <div className="grid gap-4">
      {section('vtop', <div className="actions">
        <Button size="sm" variant="outline" disabled={blocked} onClick={canSyncVtop ? () => void syncSource('vtop') : () => onOpenVtop()}>{canSyncVtop ? 'Sync VTOP' : vtopSignedOut ? 'Sign in to VTOP' : 'Connect VTOP'}</Button>
        {canSyncVtop && vtop?.lastErrorCode === 'SESSION_UNVERIFIED' && <Button size="sm" variant="outline" disabled={blocked} onClick={() => onOpenVtop()}>Sign in to VTOP</Button>}
        {(!!vtop?.semesters?.length || vtop?.isConfigured) && options(<>
          {!!vtop.semesters?.length && <div className="field"><label htmlFor="semester">Semester</label>
            <select id="semester" className="input" value={vtop.semesterId || ''} disabled={!canSyncVtop || blocked} onChange={event => { if (event.target.value) void syncSource('vtop', event.target.value); }}>
              <option value="" disabled>Choose a semester to sync</option>
              {vtop.semesters.map(semester => <option key={semester.id} value={semester.id}>{semester.label || semester.id}</option>)}
            </select></div>}
          {disconnectButton('vtop')}
        </>)}
      </div>)}
      {other('lms')}
      {other('vitol')}
    </div>
    {dailySync?.available && <section aria-label="Daily sync"><div className="setting">
      <div><h2 id="daily-sync-title">Sync by itself</h2><p>Every day, and when you open CATlas.</p></div>
      <input type="checkbox" role="switch" className="switch" aria-labelledby="daily-sync-title" checked={dailySync.enabled} disabled={savingDaily} onChange={async event => {
        setSavingDaily(true);
        try { await setDailySync(event.target.checked); } finally { setSavingDaily(false); }
      }}/>
    </div></section>}
    <ConnectPanel/>
    {dialog === 'published' ? <PublishedAccounts onClose={() => setDialog(null)} onDone={done}/> : dialog && <ConnectDialog portal={dialog} onClose={() => setDialog(null)} onDone={done}/>}
  </div>;
}
