import {CredentialVault, indexedDbStorage, VaultError, type Portal} from '../../src/vault/credentialVault.js';
import {sessionPin} from './sessionPin.js';
import {send, type ConnectStatus, type PortalStatus, type Source} from './messages.js';

declare const __CATLAS_API__: string;
const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const names: Record<Source, string> = {vtop: 'VTOP', lms: 'LMS', vitol: 'VITOL'};

function ago(at?: number) {
  if (!at) return '';
  const minutes = Math.round((Date.now() - at) / 60_000);
  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : minutes < 1440 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} d ago`;
}
function describe(portal?: PortalStatus) {
  if (!portal) return 'Not synced yet';
  if (portal.state === 'reading') return Date.now() - portal.at > 4 * 60_000 ? 'Stopped. Try again.' : 'Reading…';
  if (portal.state === 'signed_out') return portal.message ?? 'Sign in on this portal, then sync';
  if (portal.state === 'failed') return portal.message ?? 'Could not be read';
  return `${portal.count ?? 0} ${portal.count === 1 ? 'item' : 'items'}, ${ago(portal.syncedAt)}${portal.state === 'partial' ? ' (some details missing)' : ''}`;
}
async function render() {
  const {linked, portals} = await send<ConnectStatus>({type: 'status'});
  // Syncing updates this list every few seconds. A form that the student is filling in must stay as it is.
  if (linked && !['vault-form', 'vault-unlock', 'pin-form'].some(id => !get(id).hidden)) await renderVault();
  get('linked').hidden = !linked;
  get('unlinked').hidden = linked;
  get('portals').replaceChildren(...(Object.keys(names) as Source[]).map(source => {
    const row = document.createElement('li'), name = document.createElement('strong'), text = document.createElement('span');
    row.style.setProperty('--tone', `var(--${source})`);
    row.dataset.state = portals[source]?.state ?? '';
    name.textContent = names[source];
    text.textContent = describe(portals[source]);
    row.append(name, text);
    return row;
  }));
}
const vault = new CredentialVault(indexedDbStorage(), sessionPin);
const only = (...shown: string[]) => { for (const id of ['vault-open', 'vault-form', 'vault-unlock', 'pin-form']) get(id).hidden = !shown.includes(id); };
const field = (id: string) => get<HTMLInputElement>(id);

async function renderVault() {
  const {state, pin, saved} = await vault.status();
  only(state === 'empty' ? 'vault-form' : state === 'locked' ? 'vault-unlock' : 'vault-open');
  get('vault-cancel').hidden = state === 'empty';
  get('pin-toggle').textContent = pin ? 'Remove PIN' : 'Add a PIN';
  get('pin-toggle').dataset.pin = String(pin);
  get('vault-lock').hidden = !pin;
  if (state === 'empty') choose('vtop');
  get('logins').replaceChildren(...(Object.keys(names) as Source[]).map(source => {
    const row = document.createElement('li'), text = document.createElement('span'), login = saved[source];
    const change = document.createElement('button');
    text.textContent = `${names[source]}: ${login ? login.username + (login.published ? ' (from VTOP)' : '') : source === 'vtop' ? 'not saved' : 'not saved yet'}`;
    change.type = 'button'; change.textContent = login ? 'Change' : 'Add';
    change.setAttribute('aria-label', `${change.textContent} ${names[source]} sign-in`);
    change.addEventListener('click', () => { choose(source, login?.username); only('vault-form'); field('login-name').focus(); });
    row.append(text, change);
    return row;
  }));
}
function choose(source: Portal, username = '') {
  field('login-portal').value = source;
  get('vault-title').textContent = `${names[source]} sign-in`;
  field('login-name').value = username;
  field('login-password').value = '';
  get('site-field').hidden = source !== 'vitol';
  get<HTMLSelectElement>('login-site').value = '';
}
/** Run one vault change, show its problem or the new state, and clear every secret from the page. */
async function change(event: Event | undefined, work: () => Promise<unknown>, done = '') {
  event?.preventDefault();
  let note = done;
  try { await work(); }
  catch (error) { note = error instanceof VaultError ? error.message + (error.retryAt ? ` Try again at ${new Date(error.retryAt).toLocaleTimeString()}.` : '') : 'That did not work. Try again.'; }
  for (const id of ['login-password', 'pin', 'new-pin']) field(id).value = '';
  get('vault-note').textContent = note;
  await renderVault();
  return note === done;
}
get('vault-form').addEventListener('submit', async event => {
  const source = field('login-portal').value as Portal, login = {username: field('login-name').value, password: field('login-password').value,
    ...(source === 'vitol' && field('login-site').value ? {host: field('login-site').value} : {})};
  const saved = await change(event, async () => {
    await vault.save(source, login);
    const {rejected = []} = await chrome.storage.local.get('rejected') as {rejected?: Source[]};
    await chrome.storage.local.set({rejected: rejected.filter(item => item !== source), autofillOff: false});
  }, 'Saved and encrypted on this computer.');
  if (saved) { await send({type: 'sync'}); await render(); }
});
get('vault-cancel').addEventListener('click', () => void renderVault());
get('vault-unlock').addEventListener('submit', async event => {
  const pin = field('pin').value;
  // Portals that were waiting for the PIN can go on now.
  if (await change(event, () => vault.unlock(pin)) && Object.values((await send<ConnectStatus>({type: 'status'})).portals).some(portal => portal.state === 'signed_out')) { await send({type: 'sync'}); await render(); }
});
get('vault-lock').addEventListener('click', event => void change(event, () => vault.lock()));
get('pin-toggle').addEventListener('click', event => {
  if (get('pin-toggle').dataset.pin === 'true') return void change(event, () => vault.removePin(), 'PIN removed.');
  only('pin-form'); field('new-pin').focus();
});
get('pin-form').addEventListener('submit', event => { const pin = field('new-pin').value; void change(event, () => vault.setPin(pin), 'PIN set. It is asked for once after each browser start.'); });
for (const id of ['vault-forget', 'vault-forgot']) get(id).addEventListener('click', event => void change(event, async () => { await chrome.storage.local.set({autofillOff: true}); await chrome.storage.session.remove('typed'); await vault.clear(); }, 'Saved sign-ins deleted from this computer. CATlas will not save any until you add one.'));

const openCatlas = (path: string) => void chrome.tabs.create({url: __CATLAS_API__ + path}).then(() => window.close());

get('sync').addEventListener('click', async () => {
  get<HTMLButtonElement>('sync').disabled = true;
  await send({type: 'sync'}).catch(() => {});
  get('hint').textContent = 'Portal tabs open in the background and close when they are done.';
  await render();
  window.setTimeout(() => { get<HTMLButtonElement>('sync').disabled = false; }, 4000);
});
get('open').addEventListener('click', event => { event.preventDefault(); openCatlas('/dashboard'); });
get('start').addEventListener('click', () => openCatlas('/sources?link=extension'));
get('unlink').addEventListener('click', async () => { await send({type: 'unlink'}); await render(); });
get('pair').addEventListener('submit', async event => {
  event.preventDefault();
  const result = await send<{success: boolean; message?: string}>({type: 'pair', code: get<HTMLInputElement>('code').value});
  get('pair-error').textContent = result.success ? '' : result.message ?? 'That code did not work.';
  await render();
});
chrome.storage.onChanged.addListener(() => void render());
void render();
