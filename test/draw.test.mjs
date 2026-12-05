import { strict as assert } from 'node:assert';
import test from 'node:test';
import { TestD1 } from './helpers/d1.mjs';
import { onRequest } from '../functions/api/draw/[[path]].js';
import { onRequest as blog } from '../functions/api/blog/[[path]].js';

const origin = 'https://local.test';
const secret = 'only-a-local-test-draw-key';
const post = (body, cookie) => ({ method: 'POST', body, cookie });
function fixture(t, { configured = true } = {}) {
  const DB = new TestD1();
  t.after(() => DB.close());
  const env = { DB, ...(configured ? { ADMIN_TOKEN: secret } : {}) };
  async function call(path, { method = 'GET', body, cookie, site = origin, ip = '192.0.2.2' } = {}) {
    const headers = { origin: site, 'cf-connecting-ip': ip };
    if (cookie) headers.cookie = cookie;
    const request = new Request(origin + '/api/draw/' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return onRequest({ request, env });
  }
  async function login() {
    const response = await call('session', post({ admin: secret }));
    assert.equal(response.status, 200);
    return response.headers.get('set-cookie').split(';')[0];
  }
  return { call, login, DB, env };
}

const activity = (override = {}) => ({
  id: '0123456789abcdef', title: '冬日抽奖', prize: '明信片', quantity: 2,
  deadline: Date.now() + 60000, fields: ['nickname', 'email'], ...override,
});

test('抽奖发布、报名名单和清除操作需验证私密管理会话', async t => {
  const { call, login, env } = fixture(t, { configured: false });
  assert.deepEqual(await (await call('session')).json(), { admin: false, configured: false });
  assert.equal((await call('session', post({ admin: secret }))).status, 503);
  env.GIVEAWAY_ADMIN_TOKEN = secret;
  assert.equal((await call('events', post(activity()))).status, 403);
  const owner = await login();
  assert.equal((await call('events', { ...post(activity(), owner), site: 'https://elsewhere.test' })).status, 403);
  assert.equal((await call('events', post(activity({ fields: ['qq', 'email'] }), owner))).status, 400);
  const blogSession = await blog({ env: { ...env, ADMIN_TOKEN: secret }, request: new Request(origin + '/api/blog/session', {
    method: 'POST', body: JSON.stringify({ admin: secret }), headers: { origin },
  }) });
  const blogCookie = blogSession.headers.get('set-cookie').split(';')[0];
  assert.equal((await call('events', post(activity(), blogCookie))).status, 403);
  assert.equal((await call('events', post(activity(), owner))).status, 201);
  assert.equal((await call('events/0123456789abcdef/entries')).status, 403);
  assert.equal((await call('events/0123456789abcdef/entries', { method: 'DELETE', cookie: owner })).status, 409);
});

test('并发发布和报名不产生重复条目，开奖一次性锁定，公开响应不泄露资料', async t => {
  const { call, login, DB } = fixture(t);
  const owner = await login();
  const item = activity();
  const url = 'events/' + item.id;
  const posts = await Promise.all([call('events', post(item, owner)), call('events', post(item, owner))]);
  assert.deepEqual(posts.map(response => response.status).sort(), [200, 201]);
  assert.equal((await call('events', post({ ...item, title: '另一个活动' }, owner))).status, 409);
  assert.equal((await (await call('events')).json()).events.length, 1);
  const signup = (number, key = crypto.randomUUID()) => ({ key, answers: { nickname: `昵称 ${number}`, email: `user${number}@example.test` } });
  const original = signup(1);
  const repeated = await Promise.all([call(url + '/join', post(original)), call(url + '/join', post(original))]);
  const receipts = await Promise.all(repeated.map(response => response.json()));
  assert.deepEqual(receipts[0], receipts[1]);
  assert.match(receipts[0].code, /^[A-F0-9]{8}$/);
  assert.equal((await call(url + '/join', post(signup(1)))).status, 409);
  for (const number of [2, 3, 4]) assert.equal((await call(url + '/join', post(signup(number)))).status, 201);
  await DB.prepare('UPDATE draw_events SET deadline=? WHERE id=?').bind(Date.now() - 1000, item.id).run();
  const [one, two, late] = await Promise.all([call(url), call(url), call(url + '/join', post(signup(5)))]);
  assert.equal(late.status, 409);
  const data = await one.json();
  const result = data.event;
  assert.deepEqual(result, (await two.json()).event);
  assert.equal(result.count, 4);
  assert.equal(new Set(result.winners).size, 2);
  assert.doesNotMatch(JSON.stringify(data), /@example\.test|昵称|answers|hash/);
  const { entries } = await (await call(url + '/entries', { cookie: owner })).json();
  assert.equal(entries.length, 4);
  assert.ok(result.winners.every(code => entries.some(entry => entry.code === code)));
  assert.equal(entries[0].answers.email.includes('@example.test'), true);
  assert.equal((await call(url + '/entries', { method: 'DELETE', cookie: owner })).status, 200);
  const cleared = await (await call(url + '/entries', { cookie: owner })).json();
  assert.ok(cleared.entries.every(entry => Object.keys(entry.answers).length === 0));
  assert.deepEqual((await (await call(url)).json()).event.winners, result.winners);
});

test('无人报名也会开奖并保存空结果', async t => {
  const { call, login, DB } = fixture(t);
  const owner = await login();
  const item = activity({ fields: [] });
  assert.equal((await call('events', post(item, owner))).status, 201);
  await DB.prepare('UPDATE draw_events SET deadline=? WHERE id=?').bind(Date.now() - 1000, item.id).run();
  const { event } = await (await call('events/' + item.id)).json();
  assert.equal(event.count, 0);
  assert.notEqual(event.drawnAt, null);
  assert.deepEqual(event.winners, []);
});
