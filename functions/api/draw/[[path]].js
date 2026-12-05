import { assertSameOrigin, createAdminSession } from '../../_lib/blog-auth.js';
import { fail, readJson } from '../../_lib/blog-db.js';
import { currentAccount, digest } from '../../_lib/accounts.js';
import { managerAccess, ownerBound, privateAdminSecret } from '../../_lib/site-owner.js';

const fields = ['nickname', 'email', 'qq', 'note'];
const idPattern = /^[a-f0-9]{16}$/;
const keyPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const nowSql = "(unixepoch('now') * 1000)";
const initialized = new WeakMap();
const secret = env => privateAdminSecret(env.GIVEAWAY_ADMIN_TOKEN) || privateAdminSecret(env.ADMIN_TOKEN);
const session = createAdminSession({
  cookieName: 'peco_draw_admin', scope: 'giveaway-admin', keyPrefix: 'peco/draw/v1/', path: '/api/draw', secret,
});
const schema = [
  `CREATE TABLE IF NOT EXISTS draw_events (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, prize TEXT NOT NULL, quantity INTEGER NOT NULL,
    fields TEXT NOT NULL, deadline INTEGER NOT NULL, created_at INTEGER NOT NULL,
    drawn_at INTEGER, winning_codes TEXT, cleared_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS draw_entries (
    event_id TEXT NOT NULL REFERENCES draw_events(id), browser_key TEXT NOT NULL, code TEXT NOT NULL,
    contact_hash TEXT, network_hash TEXT, answers TEXT NOT NULL, created_at INTEGER NOT NULL,
    PRIMARY KEY(event_id, browser_key), UNIQUE(event_id, code), UNIQUE(event_id, contact_hash)
  )`,
  'CREATE INDEX IF NOT EXISTS draw_entries_network ON draw_entries(event_id, network_hash, created_at)',
];

const json = (body, status = 200, extra = {}) => Response.json(body, { status, headers: {
  'cache-control': 'no-store, private', 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', ...extra,
} });

function cleanText(value, max, label, required = true) {
  const clean = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  if ((required && !clean) || [...clean].length > max || /[\u0000-\u001f\u007f]/u.test(clean)) {
    throw fail(400, `${label}${required ? '不能为空，且' : ''}最多 ${max} 个字`);
  }
  return clean;
}

function signupSettings(row) {
  const saved = JSON.parse(row.fields);
  // Existing activities store a bare list and keep browser-based signup.
  return Array.isArray(saved) ? { fields: saved, requiresAccount: false } : saved;
}

function summary(row) {
  return {
    id: row.id, title: row.title, prize: row.prize, quantity: row.quantity,
    ...signupSettings(row), deadline: row.deadline, drawnAt: row.drawn_at,
    count: row.count, cleared: row.cleared_at !== null,
    winners: row.drawn_at === null ? [] : JSON.parse(row.winning_codes),
  };
}

async function readEvent(db, id) {
  const row = await db.prepare(`SELECT e.*, (SELECT count(*) FROM draw_entries WHERE event_id=e.id) AS count
    FROM draw_events e WHERE id=?`).bind(id).first();
  if (!row) throw fail(404, '这个抽奖活动不存在');
  return row;
}

async function drawIfDue(db, row) {
  if (row.drawn_at !== null || row.deadline > Date.now()) return row;
  // The database locks the result once, including an empty result. A retry returns the same draw.
  await db.prepare(`UPDATE draw_events SET drawn_at=${nowSql}, winning_codes=(
    SELECT json_group_array(code) FROM (
      SELECT code FROM draw_entries WHERE event_id=? ORDER BY random() LIMIT ?
    )
  ) WHERE id=? AND drawn_at IS NULL AND deadline <= ${nowSql}`)
    .bind(row.id, row.quantity, row.id).run();
  return readEvent(db, row.id);
}

const accountKey = (eventId, accountId) => digest(`draw:account:${eventId}:${accountId}`);
const receipt = (db, eventId, key) => db.prepare('SELECT code FROM draw_entries WHERE event_id=? AND browser_key=?').bind(eventId, key).first();

async function enter(db, row, request, env) {
  const input = await readJson(request, 4096);
  if (!input || typeof input !== 'object') throw fail(400, '报名信息格式不正确');
  const settings = signupSettings(row);
  let identity;
  if (settings.requiresAccount) {
    const account = await currentAccount(request, db);
    if (!account) throw fail(401, '请先登录网站账号再报名');
    identity = await accountKey(row.id, account.id);
  } else {
    if (typeof input.key !== 'string' || !keyPattern.test(input.key)) throw fail(400, '请刷新活动页后再报名');
    identity = await digest(`draw:${row.id}:${input.key}`);
  }
  const existing = () => receipt(db, row.id, identity);
  const previous = await existing();
  if (previous) return json(previous);
  if (row.drawn_at !== null || row.deadline <= Date.now()) throw fail(409, '报名已经截止');
  const answers = {};
  for (const field of settings.fields) {
    const label = { nickname: '昵称', email: '电子邮箱', qq: 'QQ 号', note: '留言' }[field];
    answers[field] = cleanText(input.answers?.[field], field === 'note' ? 120 : field === 'email' ? 120 : 30, label, field !== 'note');
  }
  if (answers.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answers.email)) throw fail(400, '请输入有效的电子邮箱');
  if (answers.qq && !/^[1-9]\d{4,11}$/.test(answers.qq)) throw fail(400, '请输入有效的 QQ 号');
  const signingSecret = secret(env);
  if (!signingSecret) throw fail(503, '活动暂时无法接受报名，请联系活动发布者');
  const keyedHash = value => digest(JSON.stringify([signingSecret, row.id, value]));
  const contact = answers.email ? `email:${answers.email.toLowerCase()}` : answers.qq ? `qq:${answers.qq}` : null;
  const ip = request.headers.get('cf-connecting-ip');
  const [contactHash, networkHash] = await Promise.all([contact && keyedHash(contact), ip && keyedHash(ip)]);
  const code = crypto.randomUUID().slice(0, 8).toUpperCase();
  const result = await db.prepare(`INSERT INTO draw_entries (event_id,browser_key,code,contact_hash,network_hash,answers,created_at)
    SELECT id,?,?,?,?,?,${nowSql} FROM draw_events WHERE id=? AND drawn_at IS NULL AND deadline > ${nowSql}
    AND (SELECT count(*) FROM draw_entries WHERE event_id=?) < 2000
    AND (SELECT count(*) FROM draw_entries WHERE event_id=? AND network_hash=? AND created_at > ${nowSql} - 3600000) < 10
    ON CONFLICT DO NOTHING`).bind(identity, code, contactHash, networkHash, JSON.stringify(answers), row.id, row.id, row.id, networkHash).run();
  if (result.meta.changes) return json({ code }, 201);
  const saved = await existing();
  if (saved) return json(saved);
  const latest = await readEvent(db, row.id);
  if (latest.drawn_at !== null || latest.deadline <= Date.now()) throw fail(409, '报名已经截止');
  if (latest.count >= 2000) throw fail(409, '活动报名人数已满');
  if (contactHash && await db.prepare('SELECT 1 FROM draw_entries WHERE event_id=? AND contact_hash=?').bind(row.id, contactHash).first()) {
    throw fail(409, '这个联系方式已经参加过，请在原报名设备上查看参与号');
  }
  throw fail(429, '报名太频繁，请稍后再试');
}

export async function onRequest({ request, env }) {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api\/draw\/?/, '').replace(/\/$/, '');
  const method = request.method;
  try {
    if (!['GET', 'POST', 'DELETE'].includes(method)) throw fail(405, '不支持此操作');
    if (method !== 'GET') assertSameOrigin(request);
    if (path === 'session') {
      if (method === 'GET') {
        const access = await managerAccess(request, env, session.isAdmin);
        return json({ ...access, configured: Boolean(secret(env)) && !access.viaAccount && !await ownerBound(env.DB) });
      }
      if (method === 'POST') {
        if (await ownerBound(env.DB)) throw fail(403, '请使用已绑定的站长账号登录');
        const body = await readJson(request, 4096);
        return json({ admin: true, configured: true }, 200, { 'set-cookie': await session.login(request, env, body?.admin) });
      }
      return json({ admin: false, configured: Boolean(secret(env)) }, 200, { 'set-cookie': session.logout(request) });
    }
    const [route, id, action, extra] = path.split('/');
    if (route !== 'events' || extra !== undefined || (id && !idPattern.test(id))) throw fail(404, '页面不存在');
    if ((!id && method === 'POST') || action === 'entries') {
      if (!(await managerAccess(request, env, session.isAdmin)).admin) throw fail(403, '请先进入管理员模式');
    }
    const db = env.DB;
    if (!db?.prepare || !db?.batch) throw fail(503, '暂时无法连接活动数据库');
    if (!initialized.has(db)) initialized.set(db, db.batch(schema.map(sql => db.prepare(sql))).catch(error => { initialized.delete(db); throw error; }));
    await initialized.get(db);

    if (!id && method === 'GET') {
      const page = Number(url.searchParams.get('page') ?? '1');
      if (!Number.isInteger(page) || page < 1 || page > 10000) throw fail(400, '页码不正确');
      const { results } = await db.prepare(`SELECT e.*, (SELECT count(*) FROM draw_entries WHERE event_id=e.id) AS count
        FROM draw_events e ORDER BY (e.deadline > ${nowSql}) DESC, e.created_at DESC, id DESC LIMIT 13 OFFSET ?`).bind((page - 1) * 12).all();
      return json({ events: results.slice(0, 12).map(summary), more: results.length > 12, serverTime: Date.now() });
    }
    if (!id && method === 'POST') {
      const input = await readJson(request, 4096);
      const title = cleanText(input?.title, 50, '活动名称');
      const prize = cleanText(input?.prize, 60, '奖品名称');
      const { quantity, deadline } = input;
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 50) throw fail(400, '奖品数量须为 1 至 50');
      const now = Date.now();
      if (!Number.isSafeInteger(deadline) || deadline > now + 366 * 86400000) throw fail(400, '请选择未来一年内的开奖时间');
      if (!Array.isArray(input.fields) || input.fields.length > fields.length || input.fields.some(field => !fields.includes(field)) ||
          new Set(input.fields).size !== input.fields.length || input.fields.includes('email') && input.fields.includes('qq')) {
        throw fail(400, '请选择所需资料，联系方式最多选一种');
      }
      if (typeof input.id !== 'string' || !idPattern.test(input.id)) throw fail(400, '请刷新页面后重新发布');
      const eventId = input.id;
      if (input.requiresAccount !== undefined && typeof input.requiresAccount !== 'boolean') throw fail(400, '报名方式不正确');
      const selected = JSON.stringify(input.requiresAccount ? { fields: input.fields, requiresAccount: true } : input.fields);
      const previous = await db.prepare('SELECT id FROM draw_events WHERE id=?').bind(eventId).first();
      if (!previous && deadline <= now) throw fail(400, '请选择未来一年内的开奖时间');
      const result = await db.prepare(`INSERT INTO draw_events (id,title,prize,quantity,fields,deadline,created_at)
        VALUES (?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).bind(eventId, title, prize, quantity, selected, deadline, now).run();
      const saved = await readEvent(db, eventId);
      if (saved.title !== title || saved.prize !== prize || saved.quantity !== quantity || saved.fields !== selected || saved.deadline !== deadline) {
        throw fail(409, '活动编号已使用，请刷新页面后重试');
      }
      return json({ event: summary(saved) }, result.meta.changes ? 201 : 200);
    }
    if (!id) throw fail(405, '不支持此操作');
    const row = await readEvent(db, id);
    if (!action && method === 'GET') {
      const data = { event: summary(await drawIfDue(db, row)), serverTime: Date.now() };
      if (data.event.requiresAccount) {
        const account = await currentAccount(request, db);
        data.signedIn = Boolean(account);
        data.code = account ? (await receipt(db, id, await accountKey(id, account.id)))?.code ?? null : null;
      }
      return json(data);
    }
    if (action === 'join' && method === 'POST') return await enter(db, row, request, env);
    if (action === 'entries' && method === 'GET') {
      const { results } = await db.prepare('SELECT code,answers,created_at AS joinedAt FROM draw_entries WHERE event_id=? ORDER BY created_at, code').bind(id).all();
      return json({ entries: results.map(entry => ({ ...entry, answers: JSON.parse(entry.answers) })) });
    }
    if (action === 'entries' && method === 'DELETE') {
      if (row.drawn_at === null) throw fail(409, '请先查看开奖结果，再清除报名资料');
      await db.batch([
        db.prepare("UPDATE draw_entries SET answers='{}', contact_hash=NULL, network_hash=NULL WHERE event_id=?").bind(id),
        db.prepare(`UPDATE draw_events SET cleared_at=${nowSql} WHERE id=?`).bind(id),
      ]);
      return json({ cleared: true });
    }
    throw fail(405, '不支持此操作');
  } catch (error) {
    if (error.status) return json({ error: error.message }, error.status);
    console.error('Draw API failed', error.name);
    return json({ error: '抽奖服务暂时不可用，请稍后再试' }, 503);
  }
}
