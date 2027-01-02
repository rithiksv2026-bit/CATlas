/**
 * University sign-ins, kept only on this device.
 *
 * Everything is one AES-256-GCM record. Its key is created by the browser as non-extractable, so page code can use it
 * but never read it. With a PIN, the record is first encrypted under a key derived from the PIN, then under the device key.
 *
 * What this does not stop: malware or another person using the same unlocked browser profile, and a short PIN being
 * guessed by someone who has copied the whole browser profile. It keeps passwords off the CATlas server and out of plain storage.
 */
export type Portal = 'vtop' | 'lms' | 'vitol';
export interface PortalLogin { username: string; password: string; /** Read from VTOP's own account page, not typed by the student. */ published?: boolean; host?: string; /** The CATlas workspace that saved it. */ owner?: string }
type Logins = Partial<Record<Portal, PortalLogin>>;
interface Sealed { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }
interface PinInfo { salt: Uint8Array<ArrayBuffer>; iterations: number; failures: number; retryAt: number }

/** Values must survive structured cloning, because the device key is a CryptoKey. */
export interface VaultStorage {
  get(name: string): Promise<unknown>;
  /** Writes all entries together; undefined removes one. */
  put(entries: Record<string, unknown>): Promise<void>;
  /** Stores a value only if the name is free, and returns the stored one. */
  claim(name: string, value: unknown): Promise<unknown>;
}
/** Holds the PIN key while unlocked. Memory only: never disk. */
export interface UnlockedPin { get(): Promise<number[] | undefined>; set(key: number[] | undefined): Promise<void> }

export interface VaultStatus {
  state: 'empty' | 'open' | 'locked';
  pin: boolean;
  /** Usernames only. Empty while locked. */
  saved: Partial<Record<Portal, {username: string; published: boolean}>>;
  /** After several wrong PINs, the time when the next attempt is allowed. */
  retryAt?: number;
}
export class VaultError extends Error {
  constructor(readonly code: 'LOCKED' | 'WRONG_PIN' | 'WAIT' | 'INVALID', message: string, readonly retryAt?: number) { super(message); }
}

const ITERATIONS = 600_000;
const FREE_ATTEMPTS = 5;
const PIN = /^\d{6,12}$/;
const label = new TextEncoder().encode('catlas-vault-v1');
const portals: readonly Portal[] = ['vtop', 'lms', 'vitol'];

async function seal(key: CryptoKey, data: Uint8Array<ArrayBuffer>): Promise<Sealed> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  return {iv, data: await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: label}, key, data)};
}
const open = async (key: CryptoKey, {iv, data}: Sealed) => new Uint8Array(await crypto.subtle.decrypt({name: 'AES-GCM', iv, additionalData: label}, key, data));
async function stretch(pin: string, {salt, iterations}: Pick<PinInfo, 'salt' | 'iterations'>) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, ['deriveBits']);
  return [...new Uint8Array(await crypto.subtle.deriveBits({name: 'PBKDF2', hash: 'SHA-256', salt, iterations}, base, 256))];
}
const pinKey = (bytes: number[]) => crypto.subtle.importKey('raw', new Uint8Array(bytes), 'AES-GCM', false, ['encrypt', 'decrypt']);
/** The inner layer travels as iv + data, so that the outer layer covers both. */
const join = ({iv, data}: Sealed) => { const bytes = new Uint8Array(12 + data.byteLength); bytes.set(iv); bytes.set(new Uint8Array(data), 12); return bytes; };
const split = (bytes: Uint8Array<ArrayBuffer>): Sealed => ({iv: bytes.slice(0, 12), data: bytes.slice(12).buffer});

export class CredentialVault {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly storage: VaultStorage, private readonly unlocked: UnlockedPin) {}

  /** Reading, changing and writing the record is one step, also across tabs, so two saves cannot lose each other. */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    if (globalThis.navigator?.locks) return navigator.locks.request('catlas-vault', task) as Promise<T>;
    const next = this.queue.then(task, task);
    this.queue = next.catch(() => {});
    return next;
  }
  private async deviceKey() {
    return await this.storage.get('key') as CryptoKey | undefined ??
      await this.storage.claim('key', await crypto.subtle.generateKey({name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt'])) as CryptoKey;
  }
  private pinInfo() { return this.storage.get('pin') as Promise<PinInfo | undefined>; }

  /** The outer layer. A browser that lost its key cannot read the record again, so the vault starts empty. */
  private async outer(): Promise<Uint8Array<ArrayBuffer> | undefined> {
    const record = await this.storage.get('record') as Sealed | undefined;
    if (!record) return undefined;
    try { return await open(await this.deviceKey(), record); }
    catch { await this.erase(); return undefined; }
  }
  private async load(): Promise<Logins> {
    const bytes = await this.outer();
    if (!bytes) return {};
    if (!await this.pinInfo()) return JSON.parse(new TextDecoder().decode(bytes)) as Logins;
    const key = await this.unlocked.get();
    if (!key) throw new VaultError('LOCKED', 'Enter your PIN to use saved sign-ins.');
    let plain: Uint8Array<ArrayBuffer>;
    try { plain = await open(await pinKey(key), split(bytes)); }
    catch {
      // Another tab set a different PIN, so this page's key no longer fits.
      await this.unlocked.set(undefined);
      throw new VaultError('LOCKED', 'Enter your PIN to use saved sign-ins.');
    }
    return JSON.parse(new TextDecoder().decode(plain)) as Logins;
  }
  private async store(logins: Logins, pin: {info: PinInfo; key: number[]} | 'none' | 'same' = 'same') {
    let bytes: Uint8Array<ArrayBuffer> = new TextEncoder().encode(JSON.stringify(logins));
    const key = pin === 'none' ? undefined : pin === 'same' ? await this.pinInfo() && await this.unlocked.get() : pin.key;
    if (key) bytes = join(await seal(await pinKey(key), bytes));
    await this.storage.put({record: await seal(await this.deviceKey(), bytes), ...(pin === 'same' ? {} : {pin: pin === 'none' ? undefined : pin.info})});
  }
  private async erase() {
    await this.storage.put({record: undefined, pin: undefined, key: undefined});
    await this.unlocked.set(undefined);
  }

  status(): Promise<VaultStatus> {
    return this.exclusive(async () => {
      const present = !!await this.outer(), info = await this.pinInfo();
      const retryAt = info && info.retryAt > Date.now() ? info.retryAt : undefined;
      if (!present) return {state: 'empty', pin: false, saved: {}};
      const logins = await this.load().catch(error => { if (error instanceof VaultError && error.code === 'LOCKED') return undefined; throw error; });
      if (!logins) return {state: 'locked', pin: true, saved: {}, retryAt};
      const saved = Object.fromEntries(Object.entries(logins).map(([portal, login]) => [portal, {username: login.username, published: !!login.published}]));
      return {state: 'open', pin: !!info, saved};
    });
  }
  read(portal: Portal): Promise<PortalLogin | undefined> { return this.exclusive(async () => (await this.load())[portal]); }
  save(portal: Portal, login: PortalLogin): Promise<void> {
    return this.exclusive(async () => {
      if (!portals.includes(portal) || !login.username.trim() || !login.password || login.username.length > 80 || login.password.length > 200) {
        throw new VaultError('INVALID', 'Enter a username and password.');
      }
      const logins = await this.load(), host = login.host ?? logins[portal]?.host;
      // An account that VTOP publishes never replaces one that the student typed.
      if (login.published && logins[portal] && !logins[portal].published) return;
      await this.store({...logins, [portal]: {username: login.username.trim(), password: login.password, ...(login.published ? {published: true} : {}), ...(host ? {host} : {}), ...(login.owner ? {owner: login.owner} : {})}});
    });
  }
  remove(portal: Portal): Promise<void> {
    return this.exclusive(async () => {
      const {[portal]: _removed, ...rest} = await this.load();
      if (Object.keys(rest).length) await this.store(rest); else await this.erase();
    });
  }
  /** Works while locked: a forgotten PIN must never trap a password on the device. */
  clear(): Promise<void> { return this.exclusive(() => this.erase()); }

  setPin(pin: string): Promise<void> {
    return this.exclusive(async () => {
      if (!PIN.test(pin)) throw new VaultError('INVALID', 'Use 6 to 12 digits.');
      const logins = await this.load();
      if (!Object.keys(logins).length) throw new VaultError('INVALID', 'Save a sign-in first.');
      const info: PinInfo = {salt: crypto.getRandomValues(new Uint8Array(16)), iterations: ITERATIONS, failures: 0, retryAt: 0};
      const key = await stretch(pin, info);
      await this.store(logins, {info, key});
      await this.unlocked.set(key);
    });
  }
  removePin(): Promise<void> {
    return this.exclusive(async () => {
      await this.store(await this.load(), 'none');
      await this.unlocked.set(undefined);
    });
  }
  unlock(pin: string): Promise<void> {
    return this.exclusive(async () => {
      const bytes = await this.outer(), info = await this.pinInfo();
      if (!bytes || !info) return;
      if (info.retryAt > Date.now()) throw new VaultError('WAIT', 'Too many wrong PINs. Wait before trying again.', info.retryAt);
      // Count the attempt before checking it, so that closing the page cannot give free guesses.
      const failures = info.failures + 1;
      const retryAt = failures < FREE_ATTEMPTS ? 0 : Date.now() + Math.min(30_000 * 2 ** (failures - FREE_ATTEMPTS), 3_600_000);
      await this.storage.put({pin: {...info, failures, retryAt}});
      const key = await stretch(pin, info);
      try { await open(await pinKey(key), split(bytes)); }
      catch { throw new VaultError('WRONG_PIN', 'That PIN is not correct.', retryAt || undefined); }
      await this.storage.put({pin: {...info, failures: 0, retryAt: 0}});
      await this.unlocked.set(key);
    });
  }
  lock(): Promise<void> { return this.exclusive(() => this.unlocked.set(undefined)); }
}

/** The PIN key for one open page. Reloading or closing the page locks the vault. */
export function pageMemory(): UnlockedPin {
  let key: number[] | undefined;
  return {get: async () => key, set: async next => { key = next; }};
}

export function indexedDbStorage(name = 'catlas-vault'): VaultStorage {
  const database = () => new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => request.result.createObjectStore('vault');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  async function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T> {
    const db = await database();
    try {
      return await new Promise<T>((resolve, reject) => {
        const transaction = db.transaction('vault', mode), request = work(transaction.objectStore('vault'));
        transaction.oncomplete = () => resolve(request?.result as T);
        transaction.onerror = transaction.onabort = () => reject(transaction.error);
      });
    } finally { db.close(); }
  }
  return {
    get: key => run('readonly', store => store.get(key)),
    put: async entries => { await run('readwrite', store => { for (const [key, value] of Object.entries(entries)) { if (value === undefined) store.delete(key); else store.put(value, key); } }); },
    claim: async (key, value) => {
      // Two tabs can create a key at the same moment. The first one wins and both use it.
      await run('readwrite', store => { const existing = store.getKey(key); existing.onsuccess = () => { if (existing.result === undefined) store.put(value, key); }; });
      return run('readonly', store => store.get(key));
    },
  };
}
