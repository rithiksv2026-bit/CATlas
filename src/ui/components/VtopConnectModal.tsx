import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../context/AppContext.js';
import { Modal } from './Modal.js';
import { Button } from './Button.js';
import { PasswordInput } from './PasswordInput.js';
import { officialVtopUrl } from '../vtop.js';
import { PinUnlock } from './PinUnlock.js';
import { signIns, useSignIns } from '../savedSignIns.js';
import { Loader2 } from 'lucide-react';

interface BrowserPasswordCredential extends Credential {
  readonly password: string;
}

function browserPasswordManager() {
  const PasswordCredential = (window as Window & {
    PasswordCredential?: new (data: {id: string; password: string}) => BrowserPasswordCredential;
  }).PasswordCredential;
  if (PasswordCredential && navigator.credentials) {
    return {PasswordCredential, credentials: navigator.credentials};
  }
}

// VTOP picks reCAPTCHA or its own picture CAPTCHA at random each time its sign-in page opens. Only the picture works here.
const CAPTCHA_TRIES = 15;
const CAPTCHA_PAUSE_MS = 700;

interface VtopConnectModalProps {
  isOpen: boolean;
  syncAll?: boolean;
  onClose: () => void;
  /** VTOP never showed its picture CAPTCHA. */
  onOtherWays: () => void;
  onSkipVtop?: () => void;
}

export const VtopConnectModal: React.FC<VtopConnectModalProps> = ({
  isOpen,
  syncAll = false,
  onClose,
  onOtherWays,
  onSkipVtop,
}) => {
  const { currentUser, fetchVtopCaptcha, loginVtop } = useApp();
  const isReconnect = Boolean(currentUser?.vtopConnected);

  const captchaRequest = useRef(0);
  const loginInProgress = useRef(false);
  // A private workspace has a random ID, not a VTOP username.
  const knownUsername = currentUser?.workspace ? currentUser.portalId : currentUser?.studentId;
  const studentIdRef = useRef(knownUsername);
  studentIdRef.current = knownUsername;
  const [username, setUsername] = useState(knownUsername || ''); 
  const [isChoosingPassword, setIsChoosingPassword] = useState(false);
  const [passwordManagerMessage, setPasswordManagerMessage] = useState('');
  const signInForm = useRef<HTMLFormElement>(null);
  const captchaInputRef = useRef<HTMLInputElement>(null);
  const [captchaStr, setCaptchaStr] = useState('');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [isPreparingSignIn, setIsPreparingSignIn] = useState(false);
  const [captchaImage, setCaptchaImage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const saved = useSignIns();
  // The username of the sign-in that was filled from this device. While it is set, only the CAPTCHA is asked for.
  const [filled, setFilled] = useState<string | null>(null);
  const [remember, setRemember] = useState(true);

  const fill = (form: HTMLFormElement, login: {username: string; password: string}) => {
    const usernameInput = form.elements.namedItem('username'), passwordInput = form.elements.namedItem('password');
    if (!(usernameInput instanceof HTMLInputElement) || !(passwordInput instanceof HTMLInputElement)) return false;
    usernameInput.value = login.username;
    passwordInput.value = login.password;
    setUsername(login.username);
    captchaInputRef.current?.focus();
    return true;
  };
  /** Resolves to true when this device had a sign-in to use. */
  const fillFromDevice = async (form: HTMLFormElement | null) => {
    const login = await signIns().read('vtop').catch(() => undefined);
    if (!login || !form || signInForm.current !== form || !fill(form, login)) return false;
    setFilled(login.username);
    return true;
  };

  const prepareSignIn = async (clearError = true) => {
    if (loginInProgress.current) return;
    const requestId = ++captchaRequest.current;
    setSessionId(null);
    setCaptchaStr('');
    setCaptchaImage(null);
    setIsPreparingSignIn(true);
    setBlocked(false);
    if (clearError) setErrorMessage(null);
    let res = await fetchVtopCaptcha();
    for (let tries = 1; res.interactiveChallenge && tries < CAPTCHA_TRIES && requestId === captchaRequest.current; tries++) {
      await new Promise(resolve => setTimeout(resolve, CAPTCHA_PAUSE_MS));
      if (requestId !== captchaRequest.current) return;
      res = await fetchVtopCaptcha();
    }
    if (requestId !== captchaRequest.current) return;
    setIsPreparingSignIn(false);
    if (res.interactiveChallenge) {
      setBlocked(true);
      return;
    }
    if (res.success && res.sessionId && res.captchaImage) {
      setSessionId(res.sessionId);
      setCaptchaImage(res.captchaImage);
    } else {
      setErrorMessage(res.error || 'VTOP could not load a sign-in challenge. Try again.');
    }
  };

  const fillSavedCredential = (form: HTMLFormElement, credential: BrowserPasswordCredential | null) => {
    if (credential?.type !== 'password' || !fill(form, {username: credential.id, password: credential.password})) return false;
    setPasswordManagerMessage('Saved sign-in filled. Complete the VTOP check to continue.');
    return true;
  };

  useEffect(() => {
    let cancelled = false;
    if (isOpen) {
      const initialUsername = studentIdRef.current || '';
      setIsSyncing(false);
      setIsChoosingPassword(false);
      setPasswordManagerMessage('');
      setErrorMessage(null);
      setFilled(null);
      setRemember(true);
      const form = signInForm.current;
      const usernameInput = form?.elements.namedItem('username');
      if (usernameInput instanceof HTMLInputElement && !usernameInput.value) {
        usernameInput.value = initialUsername;
      }
      setUsername(usernameInput instanceof HTMLInputElement && usernameInput.value ? usernameInput.value : initialUsername);
      void prepareSignIn();

      void (async () => {
        if (await fillFromDevice(form)) return;
        const manager = browserPasswordManager();
        if (cancelled || !manager || !form) return;
        try {
          const options: CredentialRequestOptions & { password: boolean } = { password: true, mediation: 'silent' };
          const credential = await manager.credentials.get(options) as BrowserPasswordCredential | null;
          if (cancelled || signInForm.current !== form) return;
          fillSavedCredential(form, credential);
        } catch {
          // Ignore silently when mediation:'silent' is unsupported or no credential is stored.
        }
      })();
    } else {
      captchaRequest.current++;
      setUsername('');
      setSessionId(null);
      setCaptchaStr('');
      setCaptchaImage(null);
    }
    return () => {
      cancelled = true;
      captchaRequest.current++;
    };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen || !captchaImage || !signInForm.current) return;
    const usernameInput = signInForm.current.elements.namedItem('username');
    const passwordInput = signInForm.current.elements.namedItem('password');
    if (
      usernameInput instanceof HTMLInputElement &&
      passwordInput instanceof HTMLInputElement &&
      usernameInput.value.trim() &&
      passwordInput.value
    ) {
      captchaInputRef.current?.focus();
    }
  }, [isOpen, captchaImage]);

  const useSavedPassword = async () => {
    const manager = browserPasswordManager();
    const form = signInForm.current;
    if (!manager || !form || isChoosingPassword) return;
    setIsChoosingPassword(true);
    setPasswordManagerMessage('');
    try {
      const options: CredentialRequestOptions & {password: boolean} = {password:true, mediation:'required'};
      const saved = await manager.credentials.get(options) as BrowserPasswordCredential | null;
      if (signInForm.current !== form) return;
      if (!fillSavedCredential(form, saved)) {
        setPasswordManagerMessage('Enter your VTOP sign-in details or choose a saved password.');
      }
    } catch {
      if (signInForm.current === form) setPasswordManagerMessage('You can still enter your VTOP sign-in details.');
    } finally {
      if (signInForm.current === form) setIsChoosingPassword(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (isChoosingPassword || loginInProgress.current) return;
    const fields = new FormData(e.currentTarget);
    const submittedUsername = String(fields.get('username') ?? '').trim();
    const submittedPassword = String(fields.get('password') ?? '');
    if (!submittedUsername) {
      setErrorMessage('Please enter your VTOP username.');
      return;
    }
    if (!submittedPassword) {
      setErrorMessage('Please enter your Password.');
      return;
    }
    if (!sessionId || !captchaStr.trim()) {
      setErrorMessage('Enter the characters shown in the VTOP CAPTCHA.');
      return;
    }

    loginInProgress.current = true;
    setIsSyncing(true);
    const requestId = captchaRequest.current;
    setErrorMessage(null);
    setUsername(submittedUsername);
    const res = await loginVtop({
      sessionId,
      username: submittedUsername,
      password: submittedPassword,
      captchaStr: captchaStr.trim(),
      ...(syncAll ? {syncAll:true} : {}),
    }).finally(() => { loginInProgress.current = false; });

    if (requestId !== captchaRequest.current) return;
    setIsSyncing(false);
    if (res.success) {
      if (saved.status && saved.status.state !== 'locked') {
        // Someone else's saved sign-in stays when this student does not want theirs kept.
        const theirs = !remember && saved.status.saved.vtop?.username.toUpperCase() !== submittedUsername.toUpperCase();
        // A failure to save must not undo a sign-in that worked.
        if (!theirs) await saved.change(vault => remember ? vault.save('vtop', {username: submittedUsername, password: submittedPassword}) : vault.remove('vtop')).catch(() => {});
      }
      const manager = browserPasswordManager();
      if (manager && !(remember && saved.status)) {
        try {
          const credential = new manager.PasswordCredential({id:submittedUsername, password:submittedPassword});
          void manager.credentials.store(credential).catch(() => {});
        } catch {}
      }
      onClose();
      return;
    }

    setErrorMessage(res.error === 'VTOP_INTERACTIVE_CHALLENGE' ? 'VTOP did not sign you in. Check your password and type the new CAPTCHA.' : res.message || 'VTOP authentication failed.');
    // Show the filled fields again: the saved password may be the reason.
    setFilled(null);
    if (res.error === 'VTOP_RATE_LIMITED') { setSessionId(null); setCaptchaImage(null); setCaptchaStr(''); return; }
    await prepareSignIn(false);
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      closeDisabled={isSyncing}
      title={isReconnect ? 'Sign in to VTOP again' : 'Sign in with VTOP'}
      maxWidth="md"
    >
      {isSyncing && <div className="grid justify-items-center gap-3 py-10" role="status">
        <Loader2 size={26} className="spin" aria-hidden="true"/>
        <p>Signing in to VTOP…</p>
      </div>}
      {!isSyncing && saved.status?.state === 'locked' && <div className="mb-5"><PinUnlock onUnlocked={() => void fillFromDevice(signInForm.current)}/></div>}
      {blocked && !isSyncing && <div className="grid gap-5">
        <p role="status">VTOP is not showing its CAPTCHA right now. Try again in a few minutes.</p>
        <div className="grid gap-2">
          <Button onClick={() => void prepareSignIn()}>Try again</Button>
          {onSkipVtop && <Button variant="outline" onClick={onSkipVtop}>Sync LMS and VITOL only</Button>}
          <Button variant="ghost" onClick={onOtherWays}>Other ways to connect</Button>
        </div>
      </div>}
      <form ref={signInForm} hidden={isSyncing || blocked} autoComplete="on" onSubmit={handleSubmit} className="grid gap-4">
        {filled ? <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
          <p>Signing in as <strong>{filled}</strong></p>
          <button type="button" className="link small" onClick={() => setFilled(null)}>Change sign-in</button>
        </div> : null}
        <div className="grid gap-4" hidden={!!filled}>
          <div className="field">
            <label htmlFor="vtop-username">VTOP username</label>
            <input id="vtop-username" name="username" className="input" autoComplete="username" autoCapitalize="characters" autoCorrect="off" spellCheck={false}
              type="text" defaultValue={username} onChange={(e) => setUsername(e.target.value)} placeholder="21BCE1000" required/>
          </div>
          <div className="field">
            <div className="flex items-baseline justify-between gap-2">
              <label className="label" htmlFor="vtop-password">Password</label>
              {browserPasswordManager() && <button type="button" className="link small" disabled={isChoosingPassword} onClick={() => void useSavedPassword()}>Use saved password</button>}
            </div>
            <PasswordInput id="vtop-password" name="password" autoComplete="current-password" required/>
            {passwordManagerMessage && <p role="status" className="small muted">{passwordManagerMessage}</p>}
          </div>
        </div>
        <div className="field">
          {captchaImage && <label className="label" htmlFor="vtop-captcha">CAPTCHA characters</label>}
          <div className="captcha flex flex-wrap items-center gap-3">
            {isPreparingSignIn && !captchaImage && <p className="flex items-center gap-3 h-12" role="status"><Loader2 size={20} className="spin" aria-hidden="true"/>Loading CAPTCHA…</p>}
            {captchaImage && <img src={captchaImage} alt="VTOP CAPTCHA" className="max-w-full rounded-md bg-white"/>}
            {!isPreparingSignIn && <Button size="sm" variant="ghost" disabled={isSyncing} onClick={() => void prepareSignIn()} type="button">Refresh CAPTCHA</Button>}
          </div>
          {captchaImage && <input id="vtop-captcha" ref={captchaInputRef} className="input" value={captchaStr} onChange={event => setCaptchaStr(event.target.value)}
            autoComplete="off" autoCapitalize="characters" spellCheck={false} disabled={isSyncing} required/>}
        </div>
        {errorMessage && <p role="alert" className="field-error">{errorMessage}</p>}
        {saved.status && saved.status.state !== 'locked' && <label className="flex items-start gap-3">
          <input type="checkbox" className="tick" checked={remember} onChange={event => setRemember(event.target.checked)}/>
          <span>Remember my sign-in on this device<span className="block small muted">Encrypted here, never on our servers. Next time, only the CAPTCHA.</span></span>
        </label>}
        <div className="sign-in-foot flex flex-wrap items-center justify-between gap-3 pt-1">
          <a className="link small" href={officialVtopUrl} target="_blank" rel="noopener noreferrer">Open official VTOP</a>
          <div className="actions">
            <Button type="button" variant="ghost" disabled={isSyncing} onClick={onClose}>Cancel</Button>
            <Button type="submit" isLoading={isSyncing} disabled={!sessionId || isPreparingSignIn || isSyncing || isChoosingPassword}>Sign in</Button>
          </div>
        </div>
      </form>
    </Modal>
  );
};
