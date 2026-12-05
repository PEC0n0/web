import { adminSecret } from './admin.js';
import { currentAccount, ensureAccounts, digest, equalHash, rateLimit } from './accounts.js';
import { fail } from './blog-db.js';

export function privateAdminSecret(value) {
  return typeof value === 'string' && value.trim().length >= 16 && value.length <= 512 && value !== adminSecret({})
    ? value : null;
}

export const ownerProof = env => privateAdminSecret(env.GIVEAWAY_ADMIN_TOKEN) || privateAdminSecret(env.ADMIN_TOKEN);

async function boundAccountId(db) {
  await ensureAccounts(db);
  return db.prepare('SELECT user_id FROM site_owner WHERE slot=1').first('user_id');
}

export async function ownerBound(db) {
  return Boolean(await boundAccountId(db));
}

export async function getOwnerAccess(request, env) {
  const account = await currentAccount(request, env.DB);
  const bound = account ? await boundAccountId(env.DB) : null;
  return { account, owner: Boolean(account && account.id === bound), canBindOwner: Boolean(account && !bound) };
}

export async function managerAccess(request, env, legacyCheck) {
  if ((await getOwnerAccess(request, env)).owner) return { admin: true, viaAccount: true };
  const admin = await legacyCheck(request, env) && !await ownerBound(env.DB);
  return { admin };
}

export async function bindOwner(request, env, account, supplied) {
  const db = env.DB;
  const bound = await boundAccountId(db);
  if (bound === account.id) return;
  if (bound) throw fail(409, '站长账号已绑定');
  const expected = ownerProof(env);
  if (!expected) throw fail(503, '站点还未配置私密管理暗号');
  await rateLimit(db, request, 'owner-bind', account.username);
  const candidate = typeof supplied === 'string' && supplied.length <= 512 ? supplied : '';
  const [left, right] = await Promise.all([digest(candidate), digest(expected)]);
  if (!equalHash(left, right)) throw fail(401, '管理暗号不正确');

  const result = await db.prepare('INSERT INTO site_owner (slot,user_id) VALUES (1,?) ON CONFLICT(slot) DO NOTHING')
    .bind(account.id).run();
  if (!result.meta.changes && await boundAccountId(db) !== account.id) throw fail(409, '站长账号已绑定');
}
