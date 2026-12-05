import { assertSameOrigin } from '../../_lib/blog-auth.js';
import { fail, readJson } from '../../_lib/blog-db.js';
import { bindOwner, getOwnerAccess, ownerProof } from '../../_lib/site-owner.js';
import {
  ensureAccounts, currentAccount, prepareSession, sessionCookie, closeSession, epoch,
  randomHex, digest, usernameFrom, validPassword, passwordHash, equalHash, rateLimit,
} from '../../_lib/accounts.js';

const json = (body, status = 200, headers) => Response.json(body, { status, headers: {
  'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...headers,
} });
const signIn = (request, account, token, extra, status = 200) => json({ account, ...extra }, status,
  { 'set-cookie': sessionCookie(request, token) });
const captchaSiteKey = env => env.ACCOUNT_TURNSTILE_SECRET && env.ACCOUNT_TURNSTILE_SITE_KEY || null;

async function requireCaptcha(request, env, token) {
  if (Boolean(env.ACCOUNT_TURNSTILE_SECRET) !== Boolean(env.ACCOUNT_TURNSTILE_SITE_KEY)) {
    throw fail(503, '注册验证暂时不可用，请稍后再试');
  }
  if (!captchaSiteKey(env)) return;
  if (typeof token !== 'string' || !token || token.length > 2048) throw fail(400, '请先完成人机验证');
  const result = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
    method: 'POST', body: new URLSearchParams({ secret: env.ACCOUNT_TURNSTILE_SECRET, response: token }),
    signal: AbortSignal.timeout(7000),
  });
  if (!result.ok) throw fail(503, '人机验证暂时不可用');
  const data = await result.json();
  if (!data.success || data.action !== 'account-register' || data.hostname !== new URL(request.url).hostname) {
    throw fail(400, '人机验证没有通过，请重试');
  }
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/account\/?/, '').replace(/\/$/, '');
  const db = env.DB;
  try {
    if (request.method === 'GET' && path === 'session') {
      const access = await getOwnerAccess(request, env);
      return json({ ...access, ownerKeyReady: access.canBindOwner && Boolean(ownerProof(env)), captcha: captchaSiteKey(env) });
    }
    if (request.method !== 'POST' || !['login', 'register', 'recover', 'logout', 'owner'].includes(path)) throw fail(404, '页面不存在');
    assertSameOrigin(request);
    await ensureAccounts(db);
    if (path === 'logout') {
      await closeSession(request, db);
      return json({ account: null }, 200, { 'set-cookie': sessionCookie(request, '', 0) });
    }
    if (path === 'owner') {
      const account = await currentAccount(request, db);
      if (!account) throw fail(401, '请先登录你自己的站长账号');
      const input = await readJson(request, 4096);
      await bindOwner(request, env, account, input?.key);
      return json({ account, owner: true, canBindOwner: false, ownerKeyReady: false });
    }
    const input = await readJson(request, 4096);
    const username = usernameFrom(input?.username);
    const password = validPassword(input?.password, path !== 'login');
    if (path === 'register') await requireCaptcha(request, env, input.captcha);
    await rateLimit(db, request, path, username);
    const row = await db.prepare('SELECT * FROM site_accounts WHERE username=?').bind(username).first();

    if (path === 'login') {
      const hash = await passwordHash(password, row?.salt || '00000000000000000000000000000000');
      if (!row || !equalHash(row.password_hash, hash)) throw fail(401, '用户名或密码不正确');
      const session = await prepareSession(db, row.id, hash);
      const [, inserted] = await db.batch([db.prepare('DELETE FROM site_sessions WHERE expires<=?').bind(epoch()), session.statement]);
      if (!inserted.meta.changes) throw fail(401, '用户名或密码不正确');
      await closeSession(request, db);
      return signIn(request, { id: row.id, username }, session.token);
    }

    if (path === 'register' && row) throw fail(409, '这个用户名已被使用');
    const existingCode = typeof input.recovery === 'string' ? input.recovery.replace(/[\s-]/g, '').toLowerCase() : '';
    if (path === 'recover' && (!row || !/^[a-f0-9]{32}$/.test(existingCode) ||
        !equalHash(row.recovery_hash, await digest(existingCode)))) throw fail(401, '用户名或恢复码不正确');
    const salt = randomHex(16);
    const recovery = randomHex(16);
    const [hashedPassword, recoveryHash] = await Promise.all([passwordHash(password, salt), digest(recovery)]);
    const account = { id: row?.id || crypto.randomUUID(), username };
    if (path === 'register') {
      const session = await prepareSession(db, account.id);
      try {
        await db.batch([
          db.prepare('INSERT INTO site_accounts (id,username,salt,password_hash,recovery_hash,created_at) VALUES (?,?,?,?,?,?)')
            .bind(account.id, username, salt, hashedPassword, recoveryHash, epoch()), session.statement,
        ]);
      } catch (error) {
        if (await db.prepare('SELECT id FROM site_accounts WHERE username=?').bind(username).first()) throw fail(409, '这个用户名已被使用');
        throw error;
      }
      return signIn(request, account, session.token, { recovery }, 201);
    }

    // A concurrent reset can use a given recovery code only once. Revoke old sessions in the same transaction.
    const session = await prepareSession(db, account.id, hashedPassword);
    const [updated] = await db.batch([
      db.prepare('UPDATE site_accounts SET salt=?,password_hash=?,recovery_hash=? WHERE id=? AND recovery_hash=?')
        .bind(salt, hashedPassword, recoveryHash, account.id, row.recovery_hash),
      db.prepare('DELETE FROM site_sessions WHERE user_id=? AND EXISTS (SELECT 1 FROM site_accounts WHERE id=? AND recovery_hash=?)')
        .bind(account.id, account.id, recoveryHash),
      session.statement,
    ]);
    if (!updated.meta.changes) throw fail(409, '这个恢复码已使用');
    return signIn(request, account, session.token, { recovery });
  } catch (error) {
    if (error.status) return json({ error: error.message }, error.status);
    console.error('Account API failed', error.name);
    return json({ error: '账户服务暂时不可用，请稍后再试' }, 503);
  }
}
