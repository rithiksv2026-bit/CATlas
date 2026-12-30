import {send, type ConnectStatus} from './messages.js';

/** Runs only on CATlas itself. Lets the page link this browser and start a sync without copying a code. */
const root = document.documentElement;
root.dataset.catlasConnect = chrome.runtime.getManifest().version;
const post = (message: object) => window.postMessage({from: 'catlas-connect', ...message}, location.origin);
const postStatus = async () => post({type: 'status', status: await send<ConnectStatus>({type: 'status'})});

window.addEventListener('message', event => {
  if (event.source !== window || event.origin !== location.origin || event.data?.to !== 'catlas-connect') return;
  const {type, code} = event.data;
  if (type === 'status') void postStatus().catch(() => {});
  if (type === 'sync') void send({type: 'sync'}).then(result => post({type: 'sync-started', result})).catch(() => {});
  if (type === 'pair' && typeof code === 'string') void send({type: 'pair', code}).then(result => { post({type: 'paired', result}); return postStatus(); }).catch(() => {});
});
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id === chrome.runtime.id && message?.type === 'connect-status') post({type: 'status', status: message.status});
});
void postStatus().catch(() => {});
