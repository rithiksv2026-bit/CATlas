import React, {useCallback, useEffect, useState} from 'react';
import {Monitor, Trash2} from 'lucide-react';
import {Button} from './Button.js';
import {createPairingCode, formatCode} from '../connect.js';
import {formatRelativeAge} from '../format.js';
import {useApp} from '../context/AppContext.js';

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
  return <div className="only-narrow"><details className="connect-more" open={address ? true : undefined}><summary>VTOP CAPTCHA not loading?</summary><div className="section mt-3">
    <p className="muted prose">Sign in on VTOP's own page, then tap a CATlas bookmark to save your exams here.</p>
    {!address ? <Button className="justify-self-start" size="sm" variant="outline" onClick={() => void create()}>Make my bookmark</Button> : <>
      <ol className="steps">
        <li><strong>Copy the bookmark address.</strong> <Button size="sm" variant="outline" onClick={() => void copy()}>{copied ? 'Copied' : 'Copy address'}</Button></li>
        <li><strong>Bookmark this page.</strong> Then edit that bookmark: name it CATlas and replace its address with the one you copied.</li>
        <li><strong>Sign in to VTOP, LMS or VITOL.</strong> In Chrome, type CATlas in the address bar and tap the bookmark. In Safari, open Bookmarks and tap it.</li>
      </ol>
      <div className="field"><label htmlFor="bookmark-address">Bookmark address</label><input id="bookmark-address" className="input" readOnly value={address} onFocus={event => event.currentTarget.select()}/></div>
      <p className="faint">Keep it private: it can add to your schedule.</p>
    </>}
    {error && <p role="alert" className="field-error">{error}</p>}
  </div></details></div>;
}

function PhoneLink() {
  const [code, setCode] = useState<{code: string; expiresAt: number} | null>(null);
  const [image, setImage] = useState('');
  const [error, setError] = useState('');
  const create = async () => {
    setError('');
    try {
      const next = await createPairingCode();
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
  return <div className="band only-wide">
    <div className="band-head">
      <h2>Open on your phone</h2>
      <p>Scan once. Nothing to sign in to.</p>
    </div>
    <div className="band-body">
      <div className="card u-card-stack">
        {!code ? <Button className="justify-self-start" size="sm" variant="outline" onClick={() => void create()}>Show phone code</Button>
          : <div className="flex flex-wrap items-center gap-5">
            {image && <img src={image} width="168" height="168" className="rounded-lg" alt="QR code that opens this schedule on a phone"/>}
            <p className="muted" style={{flex: '1 1 220px'}}>Scan with your phone's camera, or enter <strong className="num">{formatCode(code.code)}</strong> on its CATlas start page. Works once, for ten minutes. Don't share it.</p>
          </div>}
        {error && <p role="alert" className="field-error">{error}</p>}
      </div>
    </div>
  </div>;
}

export function ConnectPanel() {
  const {isOffline} = useApp();
  const [devices, setDevices] = useState<Device[]>([]);
  const loadDevices = useCallback(async () => {
    const response = await fetch('/api/v1/companion/devices', {cache: 'no-store'}).catch(() => null);
    const data = response?.ok ? await response.json().catch(() => null) as {devices?: Device[]} | null : null;
    if (Array.isArray(data?.devices)) setDevices(data.devices);
  }, []);
  useEffect(() => { if (!isOffline) void loadDevices(); }, [loadDevices, isOffline]);
  const remove = async (id: string) => {
    await fetch('/api/v1/companion/devices/' + encodeURIComponent(id), {method: 'DELETE'}).catch(() => {});
    await loadDevices();
  };

  return <section className="stack" aria-label="More ways to connect">
    <PhoneLink/>
    <PhoneBookmark onCreated={loadDevices}/>
    {devices.length > 0 && <div className="band">
      <div className="band-head">
        <h2>Linked browsers</h2>
      </div>
      <div className="band-body">
        <ul className="p-list">{devices.map(device => <li key={device.id} className="p-item u-static-item u-connect-row">
          <span className="p-icon"><Monitor size={20} aria-hidden="true"/></span>
          <span className="p-main"><strong>{device.label}</strong><span>Last used {formatRelativeAge(Date.parse(device.lastSeenAt))}</span></span>
          <span className="p-end"><button type="button" className="icon-btn" aria-label={`Unlink ${device.label}`} onClick={() => void remove(device.id)}><Trash2 size={16} aria-hidden="true"/></button></span>
        </li>)}</ul>
      </div>
    </div>}
  </section>;
}
