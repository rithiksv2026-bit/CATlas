import {randomBytes} from 'node:crypto';
import type {Pool} from 'pg';
import {sha256 as sessionKey} from '../domain/crypto.js';
import type {AppUser} from '../server.js';
import type {CompanionDevice} from './types.js';

export type PairingKind = 'extension' | 'phone';
export interface Pairing {owner: string; user: AppUser; kind: PairingKind}
export const PAIRING_TTL_MS = 10 * 60_000;
const DEVICE_IDLE_DAYS = 180;
const MAX_DEVICES = 10;

/** 50 random bits without look-alike letters. Codes are single use and expire after ten minutes. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export function newPairingCode() {
  return [...randomBytes(10)].map(byte => ALPHABET[byte & 31]).join('');
}
export function readPairingCode(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 24) return undefined;
  const code = value.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return code.length === 10 && [...code].every(letter => ALPHABET.includes(letter)) ? code : undefined;
}
export const newDeviceToken = () => 'cat_' + randomBytes(32).toString('base64url');

/** Only hashes of codes and tokens are stored, so a database leak cannot be replayed. */
export interface CompanionStore {
  putPairing(code: string, pairing: Pairing): Promise<void>;
  takePairing(code: string, kind: PairingKind): Promise<Pairing | undefined>;
  addDevice(token: string, owner: string, label: string): Promise<boolean>;
  useDevice(token: string): Promise<{id: string; owner: string} | undefined>;
  devices(owner: string): Promise<CompanionDevice[]>;
  removeDevice(owner: string, id: string): Promise<boolean>;
  removeDeviceByToken(token: string): Promise<void>;
  /** Count one attempt and report whether it is within the limit. */
  allow(bucket: string, subject: string, max: number, windowMs: number): Promise<boolean>;
  sweep(): Promise<void>;
}

export class MemoryCompanionStore implements CompanionStore {
  private pairings = new Map<string, Pairing & {expiresAt: number}>();
  private registered = new Map<string, CompanionDevice & {owner: string}>();
  private attempts = new Map<string, {count: number; resetAt: number}>();

  reset() { this.pairings.clear(); this.registered.clear(); this.attempts.clear(); }
  async putPairing(code: string, pairing: Pairing) {
    this.pairings.set(sessionKey(code), {...pairing, expiresAt: Date.now() + PAIRING_TTL_MS});
  }
  async takePairing(code: string, kind: PairingKind) {
    const id = sessionKey(code), found = this.pairings.get(id);
    if (!found || found.kind !== kind) return undefined;
    this.pairings.delete(id);
    return found.expiresAt > Date.now() ? {owner: found.owner, user: found.user, kind: found.kind} : undefined;
  }
  async addDevice(token: string, owner: string, label: string) {
    if ((await this.devices(owner)).length >= MAX_DEVICES) return false;
    const now = new Date().toISOString(), id = sessionKey(token);
    this.registered.set(id, {id, owner, label, createdAt: now, lastSeenAt: now});
    return true;
  }
  async useDevice(token: string) {
    const device = this.registered.get(sessionKey(token));
    if (!device) return undefined;
    device.lastSeenAt = new Date().toISOString();
    return {id: device.id, owner: device.owner};
  }
  async devices(owner: string) {
    return [...this.registered.values()].filter(device => device.owner === owner).map(({owner: _owner, ...device}) => device);
  }
  async removeDevice(owner: string, id: string) {
    return this.registered.get(id)?.owner === owner && this.registered.delete(id);
  }
  async removeDeviceByToken(token: string) { this.registered.delete(sessionKey(token)); }
  async allow(bucket: string, subject: string, max: number, windowMs: number) {
    const id = sessionKey(bucket + ':' + subject), now = Date.now(), current = this.attempts.get(id);
    if (!current || current.resetAt <= now) {
      if (this.attempts.size > 10_000) await this.sweep();
      this.attempts.set(id, {count: 1, resetAt: now + windowMs});
      return true;
    }
    return ++current.count <= max;
  }
  async sweep() {
    const now = Date.now();
    for (const [id, item] of this.pairings) if (item.expiresAt <= now) this.pairings.delete(id);
    for (const [id, item] of this.attempts) if (item.resetAt <= now) this.attempts.delete(id);
  }
}

const schema = [
  'CREATE TABLE IF NOT EXISTS catalyst_pairing (id text PRIMARY KEY, owner text NOT NULL, kind text NOT NULL, account jsonb NOT NULL, expires_at timestamptz NOT NULL)',
  'CREATE TABLE IF NOT EXISTS catalyst_companion (id text PRIMARY KEY, owner text NOT NULL, label text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(), last_seen timestamptz NOT NULL DEFAULT now())',
  'CREATE INDEX IF NOT EXISTS catalyst_companion_owner ON catalyst_companion (owner)',
  'CREATE TABLE IF NOT EXISTS catalyst_attempts (id text PRIMARY KEY, count integer NOT NULL, reset_at timestamptz NOT NULL)',
];

export class PostgresCompanionStore implements CompanionStore {
  private setup?: Promise<void>;
  constructor(private readonly pool: Pick<Pool, 'query' | 'connect'>) {}

  private ready() {
    this.setup ??= this.ensureSchema().catch(error => { this.setup = undefined; throw error; });
    return this.setup;
  }
  private async ensureSchema() {
    const {rows} = await this.pool.query<{ready: boolean}>("SELECT to_regclass('catalyst_attempts') IS NOT NULL AS ready");
    if (rows[0]?.ready) return;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SELECT pg_advisory_xact_lock(88153705)');
      for (const sql of schema) await client.query(sql);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally { client.release(); }
  }
  async putPairing(code: string, {owner, user, kind}: Pairing) {
    await this.ready();
    await this.pool.query('INSERT INTO catalyst_pairing (id,owner,kind,account,expires_at) VALUES ($1,$2,$3,$4,$5)',
      [sessionKey(code), owner, kind, JSON.stringify(user), new Date(Date.now() + PAIRING_TTL_MS)]);
  }
  async takePairing(code: string, kind: PairingKind) {
    await this.ready();
    // One statement, so two simultaneous claims can never both succeed.
    const {rows} = await this.pool.query<{owner: string; account: AppUser}>(
      'DELETE FROM catalyst_pairing WHERE id=$1 AND kind=$2 AND expires_at>now() RETURNING owner,account', [sessionKey(code), kind]);
    return rows[0] && {owner: rows[0].owner, user: rows[0].account, kind};
  }
  async addDevice(token: string, owner: string, label: string) {
    await this.ready();
    const result = await this.pool.query(
      `INSERT INTO catalyst_companion (id,owner,label) SELECT $1,$2,$3
        WHERE (SELECT count(*) FROM catalyst_companion WHERE owner=$2) < ${MAX_DEVICES}`, [sessionKey(token), owner, label]);
    return result.rowCount === 1;
  }
  async useDevice(token: string) {
    await this.ready();
    const {rows} = await this.pool.query<{id: string; owner: string}>(
      `UPDATE catalyst_companion SET last_seen=now() WHERE id=$1 AND last_seen>now()-interval '${DEVICE_IDLE_DAYS} days' RETURNING id,owner`, [sessionKey(token)]);
    return rows[0];
  }
  async devices(owner: string) {
    await this.ready();
    const {rows} = await this.pool.query<{id: string; label: string; created_at: Date; last_seen: Date}>(
      'SELECT id,label,created_at,last_seen FROM catalyst_companion WHERE owner=$1 ORDER BY created_at', [owner]);
    return rows.map(row => ({id: row.id, label: row.label, createdAt: new Date(row.created_at).toISOString(), lastSeenAt: new Date(row.last_seen).toISOString()}));
  }
  async removeDevice(owner: string, id: string) {
    await this.ready();
    return (await this.pool.query('DELETE FROM catalyst_companion WHERE owner=$1 AND id=$2', [owner, id])).rowCount === 1;
  }
  async removeDeviceByToken(token: string) {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_companion WHERE id=$1', [sessionKey(token)]);
  }
  async allow(bucket: string, subject: string, max: number, windowMs: number) {
    await this.ready();
    const {rows} = await this.pool.query<{count: number}>(
      `INSERT INTO catalyst_attempts AS a (id,count,reset_at) VALUES ($1,1,$2)
        ON CONFLICT (id) DO UPDATE SET
          count=CASE WHEN a.reset_at<=now() THEN 1 ELSE a.count+1 END,
          reset_at=CASE WHEN a.reset_at<=now() THEN EXCLUDED.reset_at ELSE a.reset_at END
        RETURNING count`, [sessionKey(bucket + ':' + subject), new Date(Date.now() + windowMs)]);
    return (rows[0]?.count ?? 1) <= max;
  }
  async sweep() {
    await this.ready();
    await this.pool.query('DELETE FROM catalyst_pairing WHERE expires_at<=now()');
    await this.pool.query('DELETE FROM catalyst_attempts WHERE reset_at<=now()');
    await this.pool.query(`DELETE FROM catalyst_companion WHERE last_seen<=now()-interval '${DEVICE_IDLE_DAYS} days'`);
    // A private workspace that no browser, phone or extension can open any more is deleted, not archived.
    await this.pool.query(`DELETE FROM catalyst_students u WHERE left(u.owner,3)='ws_'
      AND NOT EXISTS (SELECT 1 FROM catalyst_sessions s WHERE s.owner=u.owner AND s.expires_at>now())
      AND NOT EXISTS (SELECT 1 FROM catalyst_companion c WHERE c.owner=u.owner)
      AND NOT EXISTS (SELECT 1 FROM catalyst_pairing p WHERE p.owner=u.owner)`);
  }
}
