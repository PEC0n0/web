import test from 'node:test';
import assert from 'node:assert/strict';
import { TestD1 } from './helpers/d1.mjs';
import { onRequest as accounts } from '../functions/api/account/[[path]].js';
import { onRequest as drawings } from '../functions/api/draw/[[path]].js';
import { onRequest as blog } from '../functions/api/blog/[[path]].js';
import { onRequest as comments } from '../functions/api/comment.js';
import { adminSecret as originalAdminSecret } from '../functions/_lib/admin.js';

const origin = 'https://peco.example';
const oldPassword = 'first-password-test-only';
const newPassword = 'second-password-test-only';
const adminSecret = 'test-owner-secret-giveaways';
const cookieValue = response => response.headers.get('set-cookie')?.split(';')[0];
function createFixture(t) {
  const DB = new TestD1();
  DB.legacySchema();
  t.after(() => DB.close());
  const env = { DB, GIVEAWAY_ADMIN_TOKEN: adminSecret };
  async function call(path, { body, cookie, from = origin, method = body === undefined ? 'GET' : 'POST' } = {}) {
    const handler = path.startsWith('/api/draw/') ? drawings : path.startsWith('/api/blog/') ? blog
      : path.startsWith('/api/comment') ? comments : accounts;
    const headers = { origin: from, 'cf-connecting-ip': '192.0.2.88' };
    if (cookie) headers.cookie = cookie;
    return handler({ env, request: new Request(origin + path, {
      method, headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }) });
  }
  const account = (route, body, cookie) => call('/api/account/' + route, { body, cookie });
  return { account, call, DB, env };
}

test('注册自动登录，第二设备可登录，同一恢复码只用一次并撤销所有旧会话', async t => {
  const { account, call, DB } = createFixture(t);
  const user = { username: 'Forest_Train', password: oldPassword };
  assert.equal((await call('/api/account/register', { body: user, from: 'https://outside.example' })).status, 403);
  const response = await account('register', user);
  assert.equal(response.status, 201);
  assert.match(response.headers.get('set-cookie'), /HttpOnly; SameSite=Lax; Secure/);
  const firstCookie = cookieValue(response);
  const { account: saved, recovery } = await response.json();
  assert.equal(saved.username, 'forest_train');
  assert.match(recovery, /^[a-f0-9]{32}$/);
  const stored = await DB.prepare('SELECT password_hash,recovery_hash FROM site_accounts').first();
  assert.notEqual(stored.password_hash, oldPassword);
  assert.notEqual(stored.recovery_hash, recovery);
  assert.equal((await account('register', user)).status, 409);
  const second = await account('login', user);
  assert.equal(second.status, 200);
  const secondCookie = cookieValue(second);
  assert.notEqual(firstCookie, secondCookie);
  assert.equal((await (await account('session', undefined, secondCookie)).json()).account.id, saved.id);
  const reset = { ...user, password: newPassword, recovery };
  const results = await Promise.all([account('recover', reset), account('recover', reset)]);
  const successful = results.find(item => item.status === 200);
  assert.ok(successful);
  assert.ok(results.some(item => [401, 409].includes(item.status)));
  const recovered = await successful.json();
  assert.notEqual(recovered.recovery, recovery);
  for (const cookie of [firstCookie, secondCookie]) {
    assert.equal((await (await account('session', undefined, cookie)).json()).account, null);
  }
  assert.equal((await account('login', user)).status, 401);
  const session = await account('login', { ...user, password: newPassword });
  assert.equal(session.status, 200);
  const newCookie = cookieValue(session);
  await account('logout', {}, newCookie);
  assert.equal((await (await account('session', undefined, newCookie)).json()).account, null);
});

test('要求登录的抽奖跨设备只生成一个参与号，其他人看不到该参与号', async t => {
  const { account, call } = createFixture(t);
  const user = { username: 'peach_station', password: oldPassword };
  const first = cookieValue(await account('register', user));
  const second = cookieValue(await account('login', user));
  const admin = cookieValue(await call('/api/draw/session', { body: { admin: adminSecret } }));
  const activity = { id: '0123456789abcdef', title: '账号抽奖', prize: '明信片', quantity: 1,
    deadline: Date.now() + 120_000, fields: [], requiresAccount: true };
  const created = await call('/api/draw/events', { cookie: admin, body: activity });
  assert.equal(created.status, 201);
  const path = '/api/draw/events/' + activity.id;
  assert.equal((await call(path + '/join', { body: { key: crypto.randomUUID() } })).status, 401);
  const one = await call(path + '/join', { cookie: first, body: { key: crypto.randomUUID() } });
  assert.equal(one.status, 201);
  const { code } = await one.json();
  assert.equal((await (await call(path + '/join', { cookie: second, body: { key: crypto.randomUUID() } })).json()).code, code);
  const personal = await (await call(path, { cookie: second })).json();
  assert.equal(personal.code, code);
  assert.equal(personal.event.count, 1);
  const publicView = await (await call(path)).json();
  assert.equal(publicView.signedIn, false);
  assert.equal(publicView.code, null);
});

test('配置 Turnstile 后，注册请求必须通过本站的人机验证', async t => {
  const { account, env } = createFixture(t);
  env.ACCOUNT_TURNSTILE_SECRET = 'test-widget-secret';
  env.ACCOUNT_TURNSTILE_SITE_KEY = 'test-widget-key';
  assert.equal((await (await account('session')).json()).captcha, 'test-widget-key');
  const input = { username: 'new_station', password: oldPassword };
  assert.equal((await account('register', input)).status, 400);
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.equal(url, 'https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const token = init.body.get('response');
    return Response.json({ success: true, hostname: token === 'right' ? 'peco.example' : 'elsewhere.example', action: 'account-register' });
  });
  assert.equal((await account('register', { ...input, captcha: 'wrong' })).status, 400);
  assert.equal((await account('register', { ...input, captcha: 'right' })).status, 201);
});

test('站长账号须用私密暗号绑定，绑定后同一账号管理博客、抽奖和留言', async t => {
  const { account, call, DB, env } = createFixture(t);
  env.ADMIN_TOKEN = 'another-existing-admin-secret';
  const own = { username: 'actual_owner', password: oldPassword };
  const browser = cookieValue(await account('register', own));
  const visitor = cookieValue(await account('register', { ...own, username: 'peco' }));
  const oldDraw = cookieValue(await call('/api/draw/session', { body: { admin: adminSecret } }));
  const oldBlog = cookieValue(await call('/api/blog/session', { body: { admin: env.ADMIN_TOKEN } }));
  const binding = '/api/account/owner';
  assert.equal((await call(binding, { body: { key: adminSecret } })).status, 401);
  assert.equal((await call(binding, { cookie: browser, body: { key: adminSecret }, from: 'https://outside.example' })).status, 403);
  assert.equal((await call(binding, { cookie: visitor, body: { key: originalAdminSecret() } })).status, 401);
  const initial = await (await account('session', undefined, browser)).json();
  assert.equal(initial.canBindOwner, true);
  assert.equal(initial.ownerKeyReady, true);
  assert.equal((await call(binding, { cookie: browser, body: { key: adminSecret } })).status, 200);
  assert.equal((await call(binding, { cookie: visitor, body: { key: adminSecret } })).status, 409);
  assert.equal((await (await account('session', undefined, visitor)).json()).canBindOwner, false);
  assert.equal((await (await call('/api/draw/session', { cookie: oldDraw })).json()).admin, false);
  assert.equal((await (await call('/api/blog/session', { cookie: oldBlog })).json()).admin, false);
  assert.equal((await call('/api/draw/session', { body: { admin: adminSecret } })).status, 403);
  assert.equal((await call('/api/blog/session', { body: { admin: env.ADMIN_TOKEN } })).status, 403);

  const otherDevice = cookieValue(await account('login', own));
  for (const path of ['/api/draw/session', '/api/blog/session']) {
    assert.equal((await (await call(path, { cookie: otherDevice })).json()).viaAccount, true);
    assert.equal((await (await call(path, { cookie: visitor })).json()).admin, false);
  }
  const event = { id: 'a1234567890abcde', title: '站长抽奖', prize: '明信片', quantity: 1,
    deadline: Date.now() + 120_000, fields: [] };
  assert.equal((await call('/api/draw/events', { cookie: otherDevice, body: event })).status, 201);
  const draft = { title: '站长随笔', status: 'draft', blocks: [{ type: 'text', text: '测试博客草稿。' }] };
  assert.equal((await call('/api/blog/posts', { cookie: otherDevice, body: draft })).status, 201);
  await DB.prepare("INSERT INTO comments (page_id,nickname,content) VALUES ('page3','访客','测试留言')").run();
  assert.equal((await call('/api/comment?id=1&admin_token=' + env.ADMIN_TOKEN, { method: 'DELETE' })).status, 401);
  assert.equal((await call('/api/comment?id=1', { method: 'DELETE', cookie: visitor })).status, 401);
  assert.equal((await call('/api/comment?id=1', { method: 'DELETE', cookie: otherDevice })).status, 200);
  await account('logout', {}, otherDevice);
  assert.equal((await (await call('/api/blog/session', { cookie: otherDevice })).json()).admin, false);
});
