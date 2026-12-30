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
  if (portal.state === 'signed_out') return 'Sign in on this portal, then sync';
  if (portal.state === 'failed') return portal.message ?? 'Could not be read';
  return `${portal.count ?? 0} ${portal.count === 1 ? 'item' : 'items'}, ${ago(portal.syncedAt)}${portal.state === 'partial' ? ' (some details missing)' : ''}`;
}
async function render() {
  const {linked, portals} = await send<ConnectStatus>({type: 'status'});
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
