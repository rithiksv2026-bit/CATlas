import type {UnlockedPin} from '../../src/vault/credentialVault.js';

/** The PIN key while the browser is open. Session storage is memory only, and web pages and page scripts cannot read it. */
export const sessionPin: UnlockedPin = {
  get: async () => (await chrome.storage.session.get('pinKey')).pinKey as number[] | undefined,
  set: async key => { if (key) await chrome.storage.session.set({pinKey: key}); else await chrome.storage.session.remove('pinKey'); },
};
