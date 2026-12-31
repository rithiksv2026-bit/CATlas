import React, {useCallback, useEffect, useState} from 'react';
import {Bookmark, Download, Laptop, Smartphone, Trash2} from 'lucide-react';
import {Button} from './Button.js';
import {androidAppOutdated, createPairingCode, formatCode, inAndroidApp, requestConnectSync, useConnect, type ConnectSource, type ConnectStatus} from '../connect.js';
import {formatRelativeAge} from '../format.js';
import {useApp} from '../context/AppContext.js';

const portals: Array<{id: ConnectSource; name: string; url: string}> = [
  {id: 'vtop', name: 'VTOP', url: 'https://vtopcc.vit.ac.in/vtop/open/page'},
  {id: 'lms', name: 'LMS', url: 'https://lms.vit.ac.in/my/'},
  {id: 'vitol', name: 'VITOL', url: 'https://vitolcc.vit.ac.in/my/'},
];
type Device = {id: string; label: string; lastSeenAt: string};

/** For students without a laptop: a bookmark that reads the portal page they are signed in to on this phone. */
function PhoneBookmark({onCreated}: {onCreated: () => Promise<void>}) {
  const [address, setAddress] = useState('');
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    const response = await fetch('/api/v1/companion/bookmark', {method: 'POST'}).catch(() => null);
    const data = await response?.json().catch(() => null) as {token?: string; message?: string} | null | undefined;
    if (!data?.token) { setError(data?.message ?? 'Could not make the bookmark. Try again.'); return; }
    setAddress(`javascript:(()=>{const s=document.createElement('script');s.src='${window.location.origin}/catlas-reader.js?'+Date.now();s.dataset.key='${data.token}';s.onerror=()=>alert('CATlas could not load on this page.');document.body.append(s)})()`);
    await onCreated();
  };
  const copy = async () => {
    try { await navigator.clipboard.writeText(address); setCopied(true); }
    catch { setError('Copying is blocked here. Press and hold the address below to copy it.'); }
  };
  return <div className="connect-phone">
    <Bookmark size={20} aria-hidden="true"/>
    <div>
      <h3>Only have a phone?</h3>
      <p>On Android, <a className="connect-download" href="/catlas.apk" download>get the CATlas app</a>. It has one Sync button and no bookmark. On iPhone, use a CATlas bookmark: you sign in to VTOP in your phone's browser, tap the bookmark, and your exams are saved here. It works with reCAPTCHA because you complete it yourself.</p>
      {!address ? <Button size="sm" variant="outline" onClick={() => void create()}>Make my bookmark</Button> : <>
        <ol className="connect-steps">
          <li><strong>Copy the bookmark address</strong><Button size="sm" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy address'}</Button></li>
          <li><strong>Bookmark this page</strong><span>Then edit that bookmark: name it <code>CATlas</code> and replace its address with the one you copied.</span></li>
          <li><strong>Sign in to VTOP, LMS or VITOL</strong><span>In Chrome, type CATlas in the address bar and tap the bookmark. In Safari, open Bookmarks and tap it.</span></li>
        </ol>
        <label className="connect-address">Bookmark address<input readOnly value={address} onFocus={event => event.currentTarget.select()}/></label>
        <p>Keep it private: it can add data to your schedule. You can remove it under Linked browsers.</p>
      </>}
      {error && <p role="alert" className="connect-error">{error}</p>}
    </div>
  </div>;
}

function PhoneLink() {
  const [code, setCode] = useState<{code: string; expiresAt: number} | null>(null);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    try {
      const next = await createPairingCode('phone');
      setCode(next);
      // The code travels in the fragment, which browsers never send to a server or write to its logs.
      const url = `${window.location.origin}/#link=${next.code}`;
      setImage(await import('qrcode').then(({toDataURL}) => toDataURL(url, {width: 208, margin: 2})).catch(() => ''));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not create a code.'); }
  };
  useEffect(() => {
    if (!code) return;
    const timer = window.setTimeout(() => { setCode(null); setImage(''); }, Math.max(0, code.expiresAt - Date.now()));
    return () => window.clearTimeout(timer);
  }, [code]);
  return <div className="connect-phone">
    <Smartphone size={20} aria-hidden="true"/>
    <div>
      <h3>{inAndroidApp() ? 'Open on another device' : 'Open on your phone'}</h3>
      {!code && <p>Scan once and the other device shows the same schedule, with nothing to sign in to.</p>}
      {code && <div className="connect-code">
        {image && <img src={image} width="168" height="168" alt="QR code that opens this schedule on a phone"/>}
        <p>Scan with your phone's camera, or enter <strong className="connect-code-text">{formatCode(code.code)}</strong> on its CATlas start page. Works once, for ten minutes. Anyone with this code can open your schedule.</p>
      </div>}
      {error && <p role="alert" className="connect-error">{error}</p>}
      {!code && <Button size="sm" variant="outline" onClick={() => void create()}>{inAndroidApp() ? 'Show code' : 'Show phone code'}</Button>}
    </div>
  </div>;
}

/** What the extension or the Android app last read from each portal. */
function PortalList({status, action}: {status: ConnectStatus | null; action: (id: ConnectSource, name: string, url: string) => React.ReactNode}) {
  return <ul className="connect-portals">
    {portals.map(({id, name, url}) => {
      const portal = status?.portals[id];
      return <li key={id} data-source={id}>
        <strong>{name}</strong>
        <span role="status">{!portal ? 'Not read yet' : portal.state === 'reading' ? 'Reading…'
          : portal.state === 'signed_out' ? 'Signed out' : portal.state === 'failed' ? portal.message ?? 'Could not be read'
          : `${portal.count ?? 0} ${portal.count === 1 ? 'item' : 'items'}, ${formatRelativeAge(portal.syncedAt ?? portal.at)}`}</span>
        {action(id, name, url)}
      </li>;
    })}
  </ul>;
}

function AppPanel() {
  const {isOffline, syncSource} = useApp();
  const {status} = useConnect();
  const reading = portals.some(({id}) => status?.portals[id]?.state === 'reading' && Date.now() - status.portals[id]!.at < 240_000);
  return <section className="workspace-panel connect-panel" aria-labelledby="connect-title">
    <div className="connect-head">
      <span className="workspace-icon"><Smartphone size={20} aria-hidden="true"/></span>
      <div>
        <h2 id="connect-title">Your portals</h2>
        <p>When a portal needs you to sign in, CATlas opens VIT's own page. Your password goes only to VIT.</p>
      </div>
    </div>
    <PortalList status={status} action={(id, name) => <Button size="sm" variant="outline" disabled={reading || isOffline} aria-label={`Sync ${name}`} onClick={() => void syncSource(id)}>Sync</Button>}/>
    <p className="connect-auto">While a portal keeps you signed in, CATlas checks it about every hour by itself.</p>
    {androidAppOutdated() && <p>A newer CATlas app is ready. <a className="connect-download" href="/catlas.apk">Download the update</a></p>}
    <PhoneLink/>
  </section>;
}

export function ConnectPanel() { return inAndroidApp() ? <AppPanel/> : <BrowserPanel/>; }

function BrowserPanel() {
  const {isOffline} = useApp();
  const {installed, status, linking, error, link} = useConnect();
  const [devices, setDevices] = useState<Device[]>([]);
  const [manual, setManual] = useState('');
  const [manualError, setManualError] = useState('');
  const linked = installed && status?.linked === true;
  const loadDevices = useCallback(async () => {
    const response = await fetch('/api/v1/companion/devices', {cache: 'no-store'}).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) as {devices?: Device[]} | null : null;
    if (Array.isArray(data?.devices)) setDevices(data.devices);
  }, []);
  useEffect(() => { if (!isOffline) void loadDevices(); }, [loadDevices, linked, isOffline]);
  const remove = async (id: string) => {
    await fetch('/api/v1/companion/devices/' + encodeURIComponent(id), {method: 'DELETE'}).catch(() => {});
    await loadDevices();
  };
  const reading = portals.some(({id}) => status?.portals[id]?.state === 'reading' && Date.now() - status.portals[id]!.at < 240_000);

  return <section className="workspace-panel connect-panel" aria-labelledby="connect-title">
    <div className="connect-head">
      <span className="workspace-icon"><Laptop size={20} aria-hidden="true"/></span>
      <div>
        <h2 id="connect-title">CATlas Connect for your laptop</h2>
        <p>You sign in on VIT's own pages, reCAPTCHA included. The extension then sends only your dates, venues and course details here. Your password never leaves VIT's page.</p>
      </div>
    </div>

    {linked ? <>
      <PortalList status={status} action={(id, name, url) => {
        const state = status?.portals[id]?.state;
        return (state === 'signed_out' || state === 'failed') && <a className="workspace-text-link" href={url} target="_blank" rel="noopener noreferrer">Sign in to {name}</a>;
      }}/>
      <Button size="sm" isLoading={reading} disabled={reading || isOffline} onClick={() => requestConnectSync()}>Sync from this browser</Button>
      <p className="connect-auto">LMS and VITOL refresh by themselves about every 45 minutes while your browser is running. VTOP refreshes while a signed-in VTOP tab is open.</p>
    </> : installed ? <div className="connect-actions">
      <Button isLoading={linking} disabled={linking || isOffline} onClick={() => void link()}>Link this browser</Button>
      <p>The extension is installed. Link it once and it keeps this schedule up to date.</p>
    </div> : <ol className="connect-steps">
      <li><a className="connect-download" href="/catlas-connect.zip" download><Download size={16} aria-hidden="true"/> Download the extension</a><span>For Chrome, Edge or Brave on a laptop. Unzip the file.</span></li>
      <li><strong>Open <code>chrome://extensions</code></strong><span>Turn on Developer mode, choose Load unpacked, and pick the <code>catlas-connect</code> folder.</span></li>
      <li><strong>Reload this page</strong><span>A Link this browser button appears here.</span></li>
    </ol>}
    {error && <p role="alert" className="connect-error">{error}</p>}

    {installed && !linked && <details><summary>Link with a code instead</summary>
      <p>{manual ? <>Enter <strong className="connect-code-text">{formatCode(manual)}</strong> in the extension's pop-up within ten minutes.</> : 'Use this if the button does not respond.'}</p>
      {!manual && <Button size="sm" variant="outline" onClick={() => void createPairingCode('extension').then(next => setManual(next.code)).catch(reason => setManualError(reason.message))}>Get a code</Button>}
      {manualError && <p role="alert" className="connect-error">{manualError}</p>}
    </details>}

    <PhoneLink/>
    <PhoneBookmark onCreated={loadDevices}/>

    {devices.length > 0 && <div className="connect-devices">
      <h3>Linked browsers</h3>
      <ul>{devices.map(device => <li key={device.id}>
        <span>{device.label}<small>Last used {formatRelativeAge(Date.parse(device.lastSeenAt))}</small></span>
        <button type="button" className="workspace-icon-button" aria-label={`Unlink ${device.label}`} onClick={() => void remove(device.id)}><Trash2 size={16} aria-hidden="true"/></button>
      </li>)}</ul>
    </div>}
  </section>;
}
