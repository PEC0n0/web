import { fail } from './blog-db.js';

const encoder = new TextEncoder();
const lifeline = 30 * 86400;
const cookieName = 'peco_account';
const setup = new WeakMap();
const definitions = [
  `CREATE TABLE IF NOT EXISTS site_accounts (
    id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL,
    recovery_hash TEXT NOT NULL, created_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS site_sessions (
    token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES site_accounts(id), expires INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS site_sessions_account ON site_sessions(user_id)',
  'CREATE INDEX IF NOT EXISTS site_sessions_expires ON site_sessions(expires)',
  `CREATE TABLE IF NOT EXISTS site_account_limits (
    key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
  )`,
  'CREATE INDEX IF NOT EXISTS site_account_limits_expires ON site_account_limits(expires)',
  `CREATE TABLE IF NOT EXISTS site_owner (
    slot INTEGER PRIMARY KEY CHECK(slot=1), user_id TEXT NOT NULL REFERENCES site_accounts(id)
  )`,
];

export const epoch = () => Math.floor(Date.now() / 1000);
const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
export const randomHex = length => hex(crypto.getRandomValues(new Uint8Array(length)));
export async function digest(value) {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))));
}

export async function ensureAccounts(db) {
  if (!db?.batch || !db?.prepare) throw fail(503, '暂时无法连接账户数据库');
  if (!setup.has(db)) setup.set(db, db.batch(definitions.map(statement => db.prepare(statement))).catch(error => {
    setup.delete(db);
    throw error;
  }));
  await setup.get(db);
}

export function sessionCookie(request, token, age = lifeline) {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${cookieName}=${token}; Path=/; Max-Age=${age}; HttpOnly; SameSite=Lax${secure}`;
}

async function requestSessionHash(request) {
  const token = (request.headers.get('cookie') || '').match(/(?:^|;\s*)peco_account=([a-f0-9]{64})(?:;|$)/)?.[1];
  return token ? digest(token) : null;
}

export async function currentAccount(request, db) {
  const hash = await requestSessionHash(request);
  if (!hash) return null;
  await ensureAccounts(db);
  return db.prepare(`SELECT a.id, a.username FROM site_sessions s JOIN site_accounts a ON a.id=s.user_id
    WHERE s.token_hash=? AND s.expires>?`).bind(hash, epoch()).first();
}

export async function closeSession(request, db) {
  const hash = await requestSessionHash(request);
  if (hash) await db.prepare('DELETE FROM site_sessions WHERE token_hash=?').bind(hash).run();
}

export async function prepareSession(db, userId, verifiedPasswordHash) {
  const token = randomHex(32);
  const tokenHash = await digest(token);
  const expires = epoch() + lifeline;
  const statement = verifiedPasswordHash
    ? db.prepare(`INSERT INTO site_sessions (token_hash,user_id,expires)
        SELECT ?,id,? FROM site_accounts WHERE id=? AND password_hash=?`).bind(tokenHash, expires, userId, verifiedPasswordHash)
    : db.prepare('INSERT INTO site_sessions (token_hash,user_id,expires) VALUES (?,?,?)').bind(tokenHash, userId, expires);
  return { token, statement };
}

export function usernameFrom(value) {
  const name = typeof value === 'string' ? value.trim().toLowerCase() : '';
  if (!/^[a-z0-9][a-z0-9_]{2,23}$/.test(name)) throw fail(400, '用户名需为 3–24 位字母、数字或下划线，首位为字母或数字');
  return name;
}

export function validPassword(value, creating) {
  if (typeof value !== 'string' || value.length > 128 || (!creating && !value.length)) throw fail(400, '请输入有效密码');
  if (creating && [...value].length < 12) throw fail(400, '密码至少需要 12 个字符');
  return value;
}

export async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  // 100,000 iterations per operation is the deployed Workers runtime limit.
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: encoder.encode(salt), iterations: 100000 }, key, 256);
  return hex(new Uint8Array(bits));
}

export function equalHash(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const bumpLimit = (db, key, cap, expires) => db.prepare(`INSERT INTO site_account_limits (key,hits,expires) VALUES (?,1,?)
  ON CONFLICT(key) DO UPDATE SET hits=hits+1 WHERE hits<?`).bind(key, expires, cap);

export async function rateLimit(db, request, action, name) {
  const now = epoch();
  const bucket = Math.floor(now / 900);
  const ip = request.headers.get('cf-connecting-ip') || 'local';
  const ipHash = await digest(`${bucket}:${ip}`);
  const expiry = (bucket + 1) * 900;
  const network = bumpLimit(db, `${action}:network:${bucket}:${ipHash}`, action === 'register' ? 10 : 35, expiry);
  const results = await db.batch([
    db.prepare('DELETE FROM site_account_limits WHERE expires<=?').bind(now),
    network,
  ]);
  if (!results[1].meta.changes) throw fail(429, '尝试次数过多，请稍后再试');
  const day = Math.floor(now / 86400);
  const check = action === 'register'
    ? bumpLimit(db, `register:site:${day}`, 400, (day + 1) * 86400)
    : bumpLimit(db, `${action}:name:${bucket}:${name}`, 10, expiry);
  if (!(await check.run()).meta.changes) throw fail(429, '尝试次数过多，请稍后再试');
}
