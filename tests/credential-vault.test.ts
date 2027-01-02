import {afterEach, describe, expect, it, vi} from 'vitest';
import {CredentialVault, pageMemory, type VaultStorage} from '../src/vault/credentialVault.js';

function memory() {
  const data = new Map<string, unknown>();
  const storage: VaultStorage = {
    get: async key => structuredClone(data.get(key)),
    put: async entries => { for (const [key, value] of Object.entries(entries)) { if (value === undefined) data.delete(key); else data.set(key, structuredClone(value)); } },
    claim: async (key, value) => { if (!data.has(key)) data.set(key, value); return data.get(key); },
  };
  return {data, storage};
}
/** Everything a person could read from the browser's storage, as text. */
const visible = (data: Map<string, unknown>) => JSON.stringify([...data], (_key, value) =>
  value instanceof ArrayBuffer ? Buffer.from(value).toString('latin1') : ArrayBuffer.isView(value) ? Buffer.from(value as Uint8Array).toString('latin1') : value);
const login = {username: '24TST0001', password: 'fictional-secret'};
afterEach(() => { vi.useRealTimers(); });

describe('Sign-ins saved on this device', () => {
  it('returns a saved sign-in and stores no readable name, password or key', async () => {
    const {data, storage} = memory(), vault = new CredentialVault(storage, pageMemory());
    expect(await vault.status()).toEqual({state: 'empty', pin: false, saved: {}});
    await vault.save('vtop', login);
    expect(await new CredentialVault(storage, pageMemory()).read('vtop')).toEqual(login);
    expect(await vault.status()).toEqual({state: 'open', pin: false, saved: {vtop: {username: login.username, published: false}}});
    expect(visible(data)).not.toMatch(/24TST0001|fictional-secret/);
    const key = data.get('key') as CryptoKey;
    expect(key.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', key)).rejects.toThrow();
  });
  it('never encrypts twice with the same nonce', async () => {
    const {data, storage} = memory(), vault = new CredentialVault(storage, pageMemory()), seen = new Set<string>();
    for (let n = 0; n < 20; n++) { await vault.save('vtop', login); seen.add(Buffer.from((data.get('record') as {iv: Uint8Array}).iv).toString('hex')); }
    expect(seen.size).toBe(20);
  });
  it('keeps both of two saves made at the same moment', async () => {
    const vault = new CredentialVault(memory().storage, pageMemory());
    await Promise.all([vault.save('vtop', login), vault.save('lms', {...login, password: 'other'})]);
    expect((await vault.read('vtop'))?.password).toBe(login.password);
    expect((await vault.read('lms'))?.password).toBe('other');
  });
  it('never lets an account from VTOP replace one that the student typed', async () => {
    const vault = new CredentialVault(memory().storage, pageMemory());
    await vault.save('lms', {username: 'a', password: 'published', published: true});
    await vault.save('lms', {username: 'a', password: 'typed'});
    await vault.save('lms', {username: 'a', password: 'published', published: true});
    expect(await vault.read('lms')).toEqual({username: 'a', password: 'typed'});
  });
  it('keeps the known portal address when only the password changes', async () => {
    const vault = new CredentialVault(memory().storage, pageMemory());
    await vault.save('vitol', {username: 'a', password: 'old', host: 'vitolcc1.vit.ac.in'});
    await vault.save('vitol', {username: 'a', password: 'new'});
    expect(await vault.read('vitol')).toEqual({username: 'a', password: 'new', host: 'vitolcc1.vit.ac.in'});
  });
  it('locks an open page when another one changes the PIN', async () => {
    const {storage} = memory(), one = new CredentialVault(storage, pageMemory()), two = new CredentialVault(storage, pageMemory());
    await one.save('vtop', login);
    await one.setPin('482913');
    await two.unlock('482913');
    await two.setPin('775201');
    expect(await one.status()).toMatchObject({state: 'locked', pin: true, saved: {}});
    await expect(one.save('lms', login)).rejects.toMatchObject({code: 'LOCKED'});
    await one.unlock('775201');
    expect((await one.read('vtop'))?.password).toBe(login.password);
  });
  it('locks behind a PIN on a new page, and opens only with the right one', async () => {
    const {storage} = memory(), vault = new CredentialVault(storage, pageMemory());
    await vault.save('vtop', login);
    await expect(vault.setPin('123')).rejects.toMatchObject({code: 'INVALID'});
    await vault.setPin('482913');
    expect((await vault.read('vtop'))?.password).toBe(login.password);
    const later = new CredentialVault(storage, pageMemory());
    expect(await later.status()).toMatchObject({state: 'locked', pin: true, saved: {}});
    await expect(later.read('vtop')).rejects.toMatchObject({code: 'LOCKED'});
    await expect(later.save('lms', login)).rejects.toMatchObject({code: 'LOCKED'});
    await expect(later.removePin()).rejects.toMatchObject({code: 'LOCKED'});
    await expect(later.unlock('000000')).rejects.toMatchObject({code: 'WRONG_PIN'});
    await later.unlock('482913');
    expect((await later.read('vtop'))?.password).toBe(login.password);
    await later.lock();
    await expect(later.read('vtop')).rejects.toMatchObject({code: 'LOCKED'});
    await later.unlock('482913');
    await later.removePin();
    expect((await new CredentialVault(storage, pageMemory()).read('vtop'))?.password).toBe(login.password);
  });
  it('makes repeated wrong PINs wait, also after a reload, and still lets the student delete everything', async () => {
    vi.useFakeTimers({toFake: ['Date'], now: 1_900_000_000_000});
    const {data, storage} = memory(), first = new CredentialVault(storage, pageMemory());
    await first.save('vtop', login); await first.setPin('482913');
    for (let n = 0; n < 5; n++) await expect(new CredentialVault(storage, pageMemory()).unlock('111111')).rejects.toMatchObject({code: 'WRONG_PIN'});
    const locked = new CredentialVault(storage, pageMemory());
    await expect(locked.unlock('482913')).rejects.toMatchObject({code: 'WAIT', retryAt: 1_900_000_030_000});
    vi.setSystemTime(1_900_000_030_001);
    await locked.unlock('482913');
    await locked.lock();
    await locked.clear();
    expect(data.size).toBe(0);
  });
  it('starts empty instead of failing when the browser has lost the key', async () => {
    const {data, storage} = memory(), vault = new CredentialVault(storage, pageMemory());
    await vault.save('vtop', login);
    data.delete('key');
    expect(await vault.status()).toMatchObject({state: 'empty'});
    await vault.save('vtop', login);
    expect(await vault.read('vtop')).toEqual(login);
  });
});
