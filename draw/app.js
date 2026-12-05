import { saveImage } from './image.js?v=1';

const byId = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const eventId = params.get('event');
const page = Number(params.get('page') || 1);
const labels = { nickname: '昵称', email: '电子邮箱', qq: 'QQ 号', note: '留言' };
const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23',
});
const notice = (message, admin = false) => { byId(admin ? 'admin-notice' : 'page-notice').textContent = message; };
const eventUrl = id => `/draw/?event=${encodeURIComponent(id)}`;
const shareUrl = () => new URL(eventUrl(event.id), location.origin).href;
let event, entries = [], clockOffset = 0, refreshTimer, admin = false, configured = false;
let viaAccount = false;
let browserKey, entryCode, publishRequest, signedIn = false;
const storage = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); } catch { /* Private mode still permits one submission. */ } },
};

// Remove any legacy URL credential before the user can copy this address.
const supplied = params.get('admin');
if (params.has('admin')) {
  params.delete('admin');
  const url = new URL(location.href);
  url.search = params.toString();
  history.replaceState(null, '', url);
}
if (eventId && /^[a-f0-9]{16}$/.test(eventId)) {
  const accountPage = '/account/?event=' + eventId;
  byId('account-link').href = accountPage;
  byId('join-login-link').href = accountPage;
}

async function api(path, method = 'GET', data) {
  const response = await fetch('/api/draw/' + path, {
    method, cache: 'no-store',
    ...(data === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) }),
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || '暂时无法完成操作，请稍后重试');
  return result;
}

function node(tag, value, className) {
  const element = document.createElement(tag);
  if (value != null) element.textContent = value;
  if (className) element.className = className;
  return element;
}

function status(item) {
  if (item.drawnAt !== null) return '已开奖';
  return item.deadline <= Date.now() + clockOffset ? '报名已截止' : '报名中';
}

async function showList() {
  const data = await api(`events?page=${encodeURIComponent(page)}`);
  clockOffset = data.serverTime - Date.now();
  const cards = data.events.map(item => {
    const link = node('a', null, 'event-card');
    link.href = eventUrl(item.id);
    const copy = node('div');
    const date = node('time', `开奖 ${dateFormat.format(item.deadline)}`);
    date.dateTime = new Date(item.deadline).toISOString();
    copy.append(node('h2', item.title), node('p', `${item.prize} · ${item.quantity} 份`), date);
    link.append(copy, node('span', status(item), 'card-state'));
    return link;
  });
  byId('events').replaceChildren(...(cards.length ? cards : [node('p', '目前还没有抽奖活动。', 'empty')]));
  byId('event-list').hidden = false;
  byId('paging').hidden = page <= 1 && !data.more;
  byId('page-number').textContent = `第 ${page} 页`;
  byId('previous').disabled = page <= 1;
  byId('next').disabled = !data.more;
  notice('');
}

function buildJoinForm() {
  const formFields = event.fields.map(name => {
    const label = node('label', labels[name] + (name === 'note' ? '（选填）' : ''));
    const input = node('input');
    input.name = name;
    input.required = name !== 'note';
    input.maxLength = name === 'note' || name === 'email' ? 120 : 30;
    if (name === 'email') { input.type = 'email'; input.autocomplete = 'email'; }
    if (name === 'qq') { input.inputMode = 'numeric'; input.pattern = '[1-9][0-9]{4,11}'; }
    label.append(input);
    return label;
  });
  byId('join-fields').replaceChildren(...formFields);
  byId('privacy').textContent = event.fields.length
    ? '报名资料仅供发布者管理活动和联系中奖者。请勿填写住址、证件或付款信息。公开结果只显示参与号。'
    : '本活动不需要填写个人资料。报名后请保存参与号，用它查看是否中奖。';
}

function renderEvent() {
  const drawn = event.drawnAt !== null;
  const accepting = status(event) === '报名中';
  byId('event-state').textContent = status(event);
  byId('event-title').textContent = event.title;
  byId('event-prize').textContent = event.prize;
  byId('event-deadline').textContent = dateFormat.format(event.deadline);
  byId('event-quantity').textContent = `${event.quantity} 份`;
  byId('event-count').textContent = `${event.count} 人`;
  byId('result').hidden = !drawn;
  byId('result-copy').textContent = event.winners.length ? `共 ${event.winners.length} 个中奖参与号。` : '本次活动无人报名。';
  byId('winners').replaceChildren(...event.winners.map(code => node('li', code)));
  byId('save-result').hidden = !drawn;
  byId('receipt').hidden = !entryCode;
  byId('entry-code').textContent = entryCode || '';
  byId('receipt-outcome').textContent = entryCode && drawn ? (event.winners.includes(entryCode) ? '你中奖了' : '本次未中奖') : '';
  const signInNeeded = event.requiresAccount && !signedIn;
  byId('join').hidden = !accepting || Boolean(entryCode) || signInNeeded;
  byId('join-login').hidden = !signInNeeded;
  byId('join-login-text').textContent = accepting ? '本活动每个账号可报名一次。' : '登录后可查看你在本活动的参与号。';
  byId('clear-entries').hidden = !drawn || event.cleared;
  byId('intro').hidden = true;
  byId('event').hidden = false;
  document.title = `${event.title} · Peco 抽奖`;
  updateAdminPanel();
}

async function showEvent() {
  const first = !event;
  const data = await api(`events/${encodeURIComponent(eventId)}`);
  clockOffset = data.serverTime - Date.now();
  event = data.event;
  if (event.requiresAccount) {
    signedIn = data.signedIn;
    entryCode = data.code;
  }
  if (first) buildJoinForm();
  renderEvent();
  if (first) notice('');
}

function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (!event || event.drawnAt !== null || document.hidden) return;
  const remaining = event.deadline - Date.now() - clockOffset;
  refreshTimer = setTimeout(async () => {
    try { await showEvent(); } catch { /* Keep the current view and retry. */ }
    scheduleRefresh();
  }, remaining <= 0 ? 2500 : Math.max(250, Math.min(30000, remaining + 250)));
}

function updateAdminPanel() {
  byId('login').hidden = admin || !configured;
  byId('publish').hidden = !admin || Boolean(eventId);
  byId('logout').hidden = !admin || viaAccount;
  byId('owner-account').hidden = admin && !viaAccount;
  byId('manage-entries').hidden = !admin || !event;
}

function setSession(data) {
  ({ admin, configured, viaAccount = false } = data);
  updateAdminPanel();
}

function openAdmin() {
  byId('admin-panel').hidden = false;
  byId('manage').setAttribute('aria-expanded', 'true');
  notice(admin ? '' : configured ? '可以先验证旧暗号，或到「我的账号」绑定站长权限。' : '请从「我的账号」登录已绑定的站长账号。', true);
}

function action(id, fn, adminAction = false) {
  const target = byId(id);
  const form = target instanceof HTMLFormElement;
  target.addEventListener(form ? 'submit' : 'click', async e => {
    e.preventDefault();
    const button = form ? target.querySelector('[type=submit]') : target;
    if (button.disabled) return;
    button.disabled = true;
    notice('', adminAction);
    try { await fn(form ? new FormData(target) : undefined); }
    catch (error) { notice(error.message || '操作失败，请重试', adminAction); }
    finally { button.disabled = false; }
  });
}

async function copy(text) {
  if (navigator.clipboard?.writeText) {
    try { await navigator.clipboard.writeText(text); return true; } catch { /* Show manual copy field. */ }
  }
  return false;
}

function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = node('a');
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

byId('manage').setAttribute('aria-expanded', 'false');
byId('manage').setAttribute('aria-controls', 'admin-panel');
byId('manage').addEventListener('click', async () => {
  if (!byId('admin-panel').hidden) {
    byId('admin-panel').hidden = true;
    byId('manage').setAttribute('aria-expanded', 'false');
    return;
  }
  try { setSession(await api('session')); openAdmin(); }
  catch (error) { notice(error.message); }
});
byId('previous').addEventListener('click', () => { location.href = `/draw/?page=${page - 1}`; });
byId('next').addEventListener('click', () => { location.href = `/draw/?page=${page + 1}`; });
action('login', async data => {
  setSession(await api('session', 'POST', { admin: data.get('admin') }));
  byId('login').reset();
}, true);
action('logout', async () => {
  setSession(await api('session', 'DELETE'));
  entries = [];
  byId('entries').replaceChildren();
  byId('download-entries').hidden = true;
  notice('已退出管理。', true);
}, true);
action('publish', async data => {
  const input = {
    title: data.get('title'), prize: data.get('prize'), quantity: Number(data.get('quantity')),
    deadline: Date.parse(data.get('deadline') + ':00+08:00'),
    fields: [data.has('nickname') && 'nickname', data.get('contact'), data.has('note') && 'note'].filter(Boolean),
    requiresAccount: data.has('requiresAccount'),
  };
  const draft = JSON.stringify(input);
  if (publishRequest?.draft !== draft) publishRequest = { draft, id: crypto.randomUUID().replaceAll('-', '').slice(0, 16) };
  const { event: published } = await api('events', 'POST', { ...input, id: publishRequest.id });
  try { sessionStorage.setItem('draw-published', published.id); } catch { /* The activity link still works. */ }
  location.href = eventUrl(published.id);
}, true);
action('join', async data => {
  const result = await api(`events/${eventId}/join`, 'POST', { key: browserKey, answers: Object.fromEntries(data) });
  entryCode = result.code;
  if (!event.requiresAccount) storage.set('draw-code-' + eventId, entryCode);
  byId('join').reset();
  renderEvent();
  notice('报名成功。请保存你的参与号。');
  try { await showEvent(); } catch { /* The saved receipt is already available. */ }
  scheduleRefresh();
});
action('copy-link', async () => {
  if (await copy(shareUrl())) { notice('活动链接已复制。'); return; }
  byId('link-fallback').hidden = false;
  byId('share-link').value = shareUrl();
  byId('share-link').focus();
  byId('share-link').select();
});
action('copy-code', async () => {
  if (await copy(entryCode)) notice('参与号已复制。');
  else notice(`请手动保存参与号 ${entryCode}`);
});
for (const [id, result] of [['save-poster', false], ['save-result', true]]) {
  action(id, async () => {
    const blob = await saveImage(event, shareUrl(), dateFormat, result);
    saveBlob(blob, `${result ? '开奖' : '抽奖活动'}-${event.id}.png`);
    notice('图片已生成，可在下载记录中查看。');
  });
}
action('load-entries', async () => {
  const data = await api(`events/${eventId}/entries`);
  entries = data.entries;
  const winners = new Set(event.winners);
  byId('entries').replaceChildren(...entries.map(entry => {
    const item = node('div');
    item.append(node('strong', entry.code), node('p', `${winners.has(entry.code) ? '中奖 · ' : ''}${dateFormat.format(entry.joinedAt)}`));
    for (const [field, value] of Object.entries(entry.answers)) if (value) item.append(node('p', `${labels[field]}：${value}`));
    return item;
  }));
  byId('download-entries').hidden = !entries.length || event.cleared;
  notice(entries.length ? `已读取 ${entries.length} 条报名。` : '目前还没有人报名。', true);
}, true);
action('download-entries', async () => {
  const exportData = entries.map(entry => ({ ...entry, won: event.winners.includes(entry.code) }));
  saveBlob(new Blob([JSON.stringify(exportData, null, 2)], { type: 'application/json' }), `报名名单-${eventId}.json`);
}, true);
action('clear-entries', async () => {
  if (!confirm('清除报名资料后无法恢复。参与号和开奖结果会保留。继续清除吗？')) return;
  await api(`events/${eventId}/entries`, 'DELETE');
  entries = [];
  byId('entries').replaceChildren();
  byId('download-entries').hidden = true;
  event.cleared = true;
  renderEvent();
  notice('报名资料已清除。', true);
}, true);

document.addEventListener('visibilitychange', scheduleRefresh);
if (eventId) {
  const keyName = 'draw-browser-' + eventId;
  browserKey = storage.get(keyName) || crypto.randomUUID();
  storage.set(keyName, browserKey);
  entryCode = storage.get('draw-code-' + eventId);
}
const nowInShanghai = new Date(Date.now() + 8 * 3600000);
const deadlineInput = byId('publish').elements.deadline;
deadlineInput.min = nowInShanghai.toISOString().slice(0, 16);
deadlineInput.value = new Date(nowInShanghai.getTime() + 86400000).toISOString().slice(0, 16);
try {
  if (eventId) { await showEvent(); scheduleRefresh(); }
  else await showList();
} catch (error) { notice(error.message); }

try {
  setSession(await api('session'));
  if (admin && params.get('manage') === '1') openAdmin();
  if (supplied !== null) {
    openAdmin();
    if (configured && supplied) setSession(await api('session', 'POST', { admin: supplied }));
  }
  const justPublished = event && sessionStorage.getItem('draw-published') === event.id;
  if (admin && justPublished) {
    sessionStorage.removeItem('draw-published');
    openAdmin();
    notice('活动已发布，可以复制链接或保存活动图。');
  }
} catch (error) { if (supplied !== null) notice(error.message, true); }
