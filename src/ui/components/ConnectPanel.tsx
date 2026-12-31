import React, {useCallback, useEffect, useState} from 'react';
import {Download, Trash2} from 'lucide-react';
import {SourceMark} from './Badge.js';
import {Button} from './Button.js';
import {createPairingCode, formatCode, requestConnectSync, useConnect, type ConnectSource} from '../connect.js';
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
  return <div className="section">
    <h3>Only have a phone?</h3>
    <p className="muted prose">Use a CATlas bookmark. You sign in to VTOP in your phone's browser, tap the bookmark, and your exams are saved here. It works with reCAPTCHA because you complete it yourself.</p>
    {!address ? <Button className="justify-self-start" size="sm" variant="outline" onClick={() => void create()}>Make my bookmark</Button> : <>
      <ol className="steps">
        <li><strong>Copy the bookmark address.</strong> <Button size="sm" variant="outline" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy address'}</Button></li>
        <li><strong>Bookmark this page.</strong> Then edit that bookmark: name it CATlas and replace its address with the one you copied.</li>
        <li><strong>Sign in to VTOP, LMS or VITOL.</strong> In Chrome, type CATlas in the address bar and tap the bookmark. In Safari, open Bookmarks and tap it.</li>
      </ol>
      <div className="field"><label htmlFor="bookmark-address">Bookmark address</label><input id="bookmark-address" className="input" readOnly value={address} onFocus={event => event.currentTarget.select()}/></div>
      <p className="faint">Keep it private: it can add data to your schedule. You can remove it under Linked browsers.</p>
    </>}
    {error && <p role="alert" className="field-error">{error}</p>}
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
  return <div className="section">
    <h3>Open on your phone</h3>
    {!code ? <><p className="muted prose">Scan once and your phone shows the same schedule, with nothing to sign in to.</p>
      <Button className="justify-self-start" size="sm" variant="outline" onClick={() => void create()}>Show phone code</Button></>
      : <div className="flex flex-wrap items-center gap-5">
        {image && <img src={image} width="168" height="168" className="rounded-lg" alt="QR code that opens this schedule on a phone"/>}
        <p className="muted" style={{flex: '1 1 220px'}}>Scan with your phone's camera, or enter <strong className="num">{formatCode(code.code)}</strong> on its CATlas start page. It works once, for ten minutes. Anyone with this code can open your schedule.</p>
      </div>}
    {error && <p role="alert" className="field-error">{error}</p>}
  </div>;
}

export function ConnectPanel() {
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

  return <section className="stack" aria-labelledby="connect-title">
    <div className="section">
      <h2 id="connect-title">CATlas Connect for your laptop</h2>
      <p className="muted prose">The most reliable way to sync. This browser extension opens VTOP with your saved sign-in filled in, you type the CAPTCHA, and it reads VTOP, LMS and VITOL. Sign-ins stay encrypted in your browser. Only dates, rooms and course details are sent here.</p>
      {linked ? <>
        <ul className="rows">{portals.map(({id, name, url}) => {
          const portal = status?.portals[id];
          return <li key={id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2" data-source={id}>
            <SourceMark source={id}/>
            <span className="small muted" role="status">{!portal ? 'Not read yet' : portal.state === 'reading' ? 'Reading…'
              : portal.state === 'signed_out' ? 'Signed out' : portal.state === 'failed' ? portal.message ?? 'Could not be read'
              : `${portal.count ?? 0} ${portal.count === 1 ? 'item' : 'items'}, ${formatRelativeAge(portal.syncedAt ?? portal.at)}`}
              {portal && (portal.state === 'signed_out' || portal.state === 'failed') && <> <a className="link" href={url} target="_blank" rel="noopener noreferrer">Sign in to {name}</a></>}</span>
          </li>;
        })}</ul>
        {status?.vault === 'empty' && <p className="notice">Save your VTOP sign-in in the extension's window, and each sync only needs the CAPTCHA.</p>}
        {status?.vault === 'locked' && <p className="notice">Your saved sign-ins are locked. Open the extension and enter your PIN.</p>}
        <Button className="justify-self-start" size="sm" isLoading={reading} disabled={reading || isOffline} onClick={requestConnectSync}>Sync from this browser</Button>
        <p className="faint prose">LMS and VITOL refresh by themselves about every 45 minutes while your browser is running. VTOP refreshes while a signed-in VTOP tab is open.</p>
      </> : installed ? <>
        <p>The extension is installed. Link it once and it keeps this schedule up to date.</p>
        <Button className="justify-self-start" isLoading={linking} disabled={linking || isOffline} onClick={() => void link()}>Link this browser</Button>
      </> : <ol className="steps">
        <li><a className="link" href="/catlas-connect.zip" download><Download size={16} aria-hidden="true"/>Download the extension</a> for Chrome, Edge or Brave on a laptop, and unzip the file.</li>
        <li><strong>Open chrome://extensions.</strong> Turn on Developer mode, choose Load unpacked, and pick the catlas-connect folder.</li>
        <li><strong>Reload this page.</strong> A Link this browser button appears here.</li>
      </ol>}
      {error && <p role="alert" className="field-error">{error}</p>}
      {installed && !linked && <details><summary className="small">Link with a code instead</summary>
        <div className="section mt-3"><p className="muted">{manual ? <>Enter <strong className="num">{formatCode(manual)}</strong> in the extension's window within ten minutes.</> : 'Use this if the button does not respond.'}</p>
          {!manual && <Button className="justify-self-start" size="sm" variant="outline" onClick={() => void createPairingCode('extension').then(next => setManual(next.code)).catch(reason => setManualError(reason.message))}>Get a code</Button>}
          {manualError && <p role="alert" className="field-error">{manualError}</p>}</div>
      </details>}
    </div>
    <PhoneLink/>
    <PhoneBookmark onCreated={loadDevices}/>
    {devices.length > 0 && <div className="section">
      <h3>Linked browsers</h3>
      <ul className="rows">{devices.map(device => <li key={device.id} className="flex items-center justify-between gap-4 py-1">
        <span>{device.label} <span className="faint">last used {formatRelativeAge(Date.parse(device.lastSeenAt))}</span></span>
        <button type="button" className="icon-btn" aria-label={`Unlink ${device.label}`} onClick={() => void remove(device.id)}><Trash2 size={16} aria-hidden="true"/></button>
      </li>)}</ul>
    </div>}
  </section>;
}
