import React, {useState} from 'react';
import {ChevronDown, RefreshCw} from 'lucide-react';
import {useApp} from '../context/AppContext.js';
import {useConnect, type ConnectSource} from '../connect.js';
import type {SourceStatusReport} from '../types.js';
import {isVisibleOfficialExam} from '../../domain/examVisibility.js';
import {formatIstTime} from '../format.js';
import {SourceMark} from './Badge.js';
import {Button} from './Button.js';
import {LastSuccessfulSync} from './LastSuccessfulSync.js';
import {Modal} from './Modal.js';

const PORTALS: Array<{id: ConnectSource; name: string; one: string; many: string}> = [
  {id: 'vtop', name: 'VTOP', one: 'exam', many: 'exams'},
  {id: 'lms', name: 'LMS', one: 'assignment', many: 'assignments'},
  {id: 'vitol', name: 'VITOL', one: 'quiz', many: 'quizzes'},
];

function state(report?: SourceStatusReport): [string, 'ok' | 'warn' | undefined] {
  if (report?.status === 'auth_required') return ['Signed out', 'warn'];
  if (report?.status === 'degraded') return ['Partly read', 'warn'];
  if (report?.status === 'live_synced') return ['Synced', 'ok'];
  return report?.status === 'connected' ? ['Ready to sync', undefined] : ['Not connected', undefined];
}

/** One press syncs everything. The arrow beside it opens the state of each portal. */
export function SyncButton({onReconnectVtop}: {onReconnectVtop: (syncAll?: boolean) => void}) {
  const {syncSource, syncJob, sourceReports, currentUser, isOffline, syncInProgress, events = []} = useApp();
  const extension = useConnect();
  const [open, setOpen] = useState(false);
  const linked = extension.installed && extension.status?.linked === true;
  const reading = linked && PORTALS.some(({id}) => { const portal = extension.status?.portals[id]; return portal?.state === 'reading' && Date.now() - portal.at < 240_000; });
  const running = syncInProgress || reading || syncJob?.status === 'running', busy = running || !!syncJob;
  const vtop = sourceReports.vtop;
  const vtopNeedsSignIn = vtop?.status === 'auth_required' || vtop?.status === 'unconfigured' || !(vtop?.isConfigured ?? currentUser?.vtopConnected);
  // A workspace that never used VTOP can sync its other portals. Everyone else signs in to VTOP first, because it decides what is theirs.
  const withoutVtop = Boolean(currentUser?.workspace && vtop?.status !== 'auth_required' && (['lms', 'vitol'] as const).some(id => sourceReports[id]?.isConfigured || sourceReports[id]?.status === 'auth_required'));
  const sync = (source: ConnectSource | 'all') => {
    if (busy || isOffline) return;
    setOpen(false);
    // With the extension linked, syncSource hands the work to it.
    if (!linked && vtopNeedsSignIn && (source === 'vtop' || (source === 'all' ? !withoutVtop : !sourceReports[source]?.isConfigured && sourceReports[source]?.status !== 'auth_required'))) onReconnectVtop(source !== 'vtop');
    else void syncSource(source);
  };
  const count = (id: ConnectSource) => events.filter(event => event.origin === id && (id !== 'vtop' || isVisibleOfficialExam(event))).length;
  return <div className="sync">
    <Button disabled={isOffline || busy} leftIcon={<RefreshCw size={16} className={running ? 'spin' : undefined} aria-hidden="true"/>} onClick={() => sync('all')}>
      <span aria-live="polite">{isOffline ? 'Offline' : running ? 'Syncing…' : syncJob ? 'Waiting to sync' : 'Sync'}</span>
    </Button>
    <button type="button" className="btn only-wide" data-variant="outline" style={{padding: '0 9px'}} aria-label="Sync details" aria-haspopup="dialog" onClick={() => setOpen(true)}><ChevronDown size={16} aria-hidden="true"/></button>
    <Modal isOpen={open} onClose={() => setOpen(false)} title="Sync" maxWidth="lg">
      <p className="muted small">{isOffline ? 'Reconnect to sync. Your saved schedule is still available.' : linked ? 'CATlas Connect reads all three portals in this browser.' : 'Sync one portal, or press Sync to read all of them.'}</p>
      <ul className="rows mt-3">{PORTALS.map(({id, name, one, many}) => {
        const report = sourceReports[id], [label, tone] = state(report), found = count(id);
        const wait = report?.retryAfterAt && report.retryAfterAt > Date.now() ? formatIstTime(new Date(report.retryAfterAt).toISOString()) : undefined;
        return <li key={id} className="row" style={{gridTemplateColumns: 'minmax(0, 1fr) auto', alignItems: 'center'}} data-source={id}>
          <div>
            <div className="flex flex-wrap items-center gap-2"><SourceMark source={id}/><span className="tag" data-tone={tone}>{label}</span></div>
            <p className="small">{found ? `${found} ${found === 1 ? one : many}` : `No ${many}`}</p>
            <p className="faint">{wait ? `${name} asked CATlas to wait until ${wait}.` : <LastSuccessfulSync at={report?.lastSuccessfulSyncAt}/>}</p>
            {report?.lastErrorMessage && report.status !== 'live_synced' && <p className="small" style={{color: 'var(--warn)'}}>{report.lastErrorMessage}</p>}
          </div>
          <Button size="sm" variant="outline" disabled={isOffline || busy || !!wait} aria-label={`Sync ${name}`} onClick={() => sync(id)}>Sync</Button>
        </li>;
      })}</ul>
    </Modal>
  </div>;
}
