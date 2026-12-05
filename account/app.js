const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
if (params.has('admin')) {
  params.delete('admin');
  const safe = new URL(location.href);
  safe.search = params.toString();
  history.replaceState(null, '', safe);
}
const eventId = params.get('event');
const destination = /^[a-f0-9]{16}$/.test(eventId || '') ? `/draw/?event=${eventId}` : null;
const titles = { login: '登录', register: '注册账号', recover: '找回账号', recovery: '保存恢复码', 'signed-in': '我的账号' };
let profile = null;
let captchaKey, widget, captchaLoad;
let ownerAccess = {};
const message = text => { $('status').textContent = text; };

if (destination) {
  $('destination').hidden = false;
  $('return').href = destination;
  $('return').textContent = '返回抽奖活动';
}

function show(mode) {
  for (const name of Object.keys(titles)) $(name).hidden = name !== mode;
  $('account-heading').textContent = titles[mode];
  if (mode === 'signed-in') {
    $('current-name').textContent = profile.username;
    renderOwnerAccess();
  }
  if (mode === 'register' && captchaKey) renderCaptcha().catch(error => message(error.message));
}

async function continueToSite() {
  $('recovery-code').value = '';
  if (destination) location.assign(destination);
  else {
    ownerAccess = await api('session').catch(() => ({}));
    show('signed-in');
  }
}

function renderOwnerAccess() {
  $('owner-links').hidden = !ownerAccess.owner;
  $('owner-setup').hidden = !ownerAccess.canBindOwner;
  $('owner-form').hidden = !ownerAccess.ownerKeyReady;
  $('owner-help').textContent = ownerAccess.ownerKeyReady
    ? '请确认这是你长期使用的账号。绑定一次后，登录本账号即可管理博客、抽奖和留言。'
    : '站点还未启用私密管理暗号。请先在 Cloudflare Pages 的 Production 中配置，再回来绑定。';
}

$('owner-form').addEventListener('submit', async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button');
  button.disabled = true;
  try {
    ownerAccess = await api('owner', { key: form.elements.key.value });
    form.reset();
    renderOwnerAccess();
    message('站长账号已绑定。');
  } catch (error) { message(error.message); }
  finally { button.disabled = false; }
});

for (const link of document.querySelectorAll('[data-mode]')) {
  const url = new URL(location.href);
  url.searchParams.set('mode', link.dataset.mode);
  link.href = url.href;
  link.addEventListener('click', event => {
    event.preventDefault();
    history.replaceState(null, '', link.href);
    message('');
    show(link.dataset.mode);
    $(link.dataset.mode).elements.username.focus();
  });
}

async function api(path, body) {
  const response = await fetch('/api/account/' + path, {
    cache: 'no-store',
    ...(body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || '账户服务暂时不可用，请稍后再试');
  return data;
}

async function renderCaptcha() {
  $('captcha').hidden = false;
  if (!captchaLoad) captchaLoad = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.onload = resolve;
    script.onerror = () => {
      captchaLoad = null;
      script.remove();
      reject(new Error('无法加载人机验证，请检查网络后刷新页面'));
    };
    document.head.append(script);
  });
  await captchaLoad;
  if (widget === undefined) widget = window.turnstile.render('#captcha', { sitekey: captchaKey, action: 'account-register', size: 'flexible' });
}

for (const endpoint of ['login', 'register', 'recover']) {
  const form = $(endpoint);
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button');
    button.disabled = true;
    message('');
    try {
      const body = Object.fromEntries(new FormData(form));
      if (endpoint === 'register' && captchaKey) {
        await renderCaptcha();
        body.captcha = window.turnstile.getResponse(widget);
        if (!body.captcha) throw new Error('请先完成人机验证');
      }
      const data = await api(endpoint, body);
      profile = data.account;
      form.reset();
      if (data.recovery) {
        $('recovery-code').value = data.recovery.match(/.{1,8}/g).join('-');
        show('recovery');
      } else await continueToSite();
    } catch (error) {
      message(error.message);
      if (endpoint === 'register' && widget !== undefined) window.turnstile.reset(widget);
    } finally { button.disabled = false; }
  });
}

$('copy').addEventListener('click', async () => {
  const input = $('recovery-code');
  try { await navigator.clipboard.writeText(input.value); message('恢复码已复制。'); }
  catch { input.select(); message('请手动复制选中的恢复码。'); }
});
$('continue').addEventListener('click', () => { message(''); continueToSite(); });
$('logout').addEventListener('click', async () => {
  $('logout').disabled = true;
  try { await api('logout', {}); profile = null; ownerAccess = {}; $('owner-setup').open = false; show('login'); message('已退出。'); }
  catch (error) { message(error.message); }
  finally { $('logout').disabled = false; }
});

try {
  const data = await api('session');
  profile = data.account;
  ownerAccess = data;
  captchaKey = data.captcha;
  message('');
  const requested = params.get('mode');
  show(['login', 'register', 'recover'].includes(requested) && (requested === 'recover' || !profile)
    ? requested : profile ? 'signed-in' : 'login');
} catch (error) { show('login'); message(error.message); }
