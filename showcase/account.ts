import { clearAuthSession, getAuthToken, setAuthToken, setAuthUser } from '../src/auth';
import { checkWebSession, managementDestination, type WebSession } from '../src/webSession';

type Mode = 'login' | 'register' | 'forgot';
const backend = import.meta.env.VITE_BACKEND_URL || '';
const dialog = document.querySelector<HTMLDialogElement>('#account-dialog')!;
const form = document.querySelector<HTMLFormElement>('#account-form')!;
const field = (name: string) => form.elements.namedItem(name) as HTMLInputElement;
const username = field('username');
const email = field('email');
const password = field('password');
const code = field('verificationCode');
const submit = document.querySelector<HTMLButtonElement>('#account-submit')!;
const send = document.querySelector<HTMLButtonElement>('#send-code')!;
const toggle = document.querySelector<HTMLButtonElement>('#password-toggle')!;
const strength = document.getElementById('password-strength')!;
const message = document.getElementById('account-message')!;
const headings = { login: '登录', register: '创建账户', forgot: '重置密码' };
const actions = { login: '登录', register: '注册', forgot: '重置密码' };
const endpoints = { login: '/api/login', register: '/api/register', forgot: '/api/password-reset' };
let mode: Mode = 'login';
// An explicit destination survives mode changes within the same dialog.
let next: string | null = null;
let registrationEnabled = true;
let signedIn = false;
let request: AbortController | undefined;
const resendAt = { login: 0, register: 0, forgot: 0 };
let timer: number | undefined;

function notice(text: string, error = false) {
  message.textContent = text;
  message.classList.toggle('error', error);
}

function renderNavigation(name = '') {
  signedIn = Boolean(name);
  document.querySelectorAll<HTMLAnchorElement>('a[href="/issues/"]').forEach(link => {
    link.hidden = !signedIn;
  });
  document.querySelectorAll<HTMLElement>('[data-account]').forEach(button => {
    const action = button.dataset.account;
    button.hidden = action === 'logout' ? !signedIn : signedIn || (action === 'register' && !registrationEnabled);
  });
  document.querySelectorAll<HTMLAnchorElement>('.account-name').forEach(link => {
    link.hidden = !signedIn;
    link.textContent = name;
    link.title = name;
  });
  document.querySelector<HTMLElement>('[data-mode="register"]')!.hidden = mode !== 'login' || !registrationEnabled;
}

function updateActions() {
  window.clearTimeout(timer);
  const seconds = Math.ceil((resendAt[mode] - Date.now()) / 1000);
  send.textContent = seconds > 0 ? seconds + ' 秒后重发' : '发送验证码';
  send.disabled = seconds > 0 || !!request;
  submit.disabled = !!request;
  submit.textContent = request ? '请稍候…' : actions[mode];
  if (seconds > 0 && dialog.open) timer = window.setTimeout(updateActions, 1000);
}

function showPassword(visible: boolean) {
  password.type = visible ? 'text' : 'password';
  toggle.setAttribute('aria-pressed', String(visible));
  toggle.setAttribute('aria-label', visible ? '隐藏密码' : '显示密码');
}

function updateStrength() {
  const value = password.value;
  if (mode === 'login' || !value) {
    strength.textContent = mode === 'login' ? '' : '6 至 64 个字符';
    return;
  }
  const mixed = /[0-9]/.test(value) && /[a-zA-Z]/.test(value);
  const strong = mixed && value.length >= 8 && /[^A-Za-z0-9]/.test(value);
  strength.textContent = value.length < 6 ? '至少 6 个字符' : strong ? '密码强度高' : mixed ? '密码强度中等' : '密码强度低';
}

function resetForm() {
  request?.abort();
  request = undefined;
  window.clearTimeout(timer);
  form.reset();
  showPassword(false);
  notice('');
}

function openAccount(target: Mode, hint = '') {
  resetForm();
  mode = target === 'register' && !registrationEnabled ? 'login' : target;
  const login = mode === 'login';
  const forgot = mode === 'forgot';
  document.getElementById('account-title')!.textContent = headings[mode];
  document.getElementById('account-user')!.hidden = username.disabled = forgot;
  document.getElementById('account-email')!.hidden = email.disabled = login;
  document.getElementById('account-code')!.hidden = code.disabled = login;
  document.querySelector('#account-user span')!.textContent = username.placeholder = login ? '用户名或邮箱' : '用户名';
  document.querySelector('#account-email span')!.textContent = email.placeholder = forgot ? '注册邮箱' : '邮箱';
  document.getElementById('password-label')!.textContent = password.placeholder = forgot ? '新密码' : '密码';
  password.autocomplete = login ? 'current-password' : 'new-password';
  updateStrength();
  form.querySelectorAll<HTMLElement>('[data-mode]').forEach(button => {
    button.hidden = button.dataset.mode === 'login' ? login : !login || (button.dataset.mode === 'register' && !registrationEnabled);
  });
  notice(target !== mode ? '本站暂时关闭注册，请使用已有账号登录。' : hint);
  if (!dialog.open) dialog.showModal();
  updateActions();
  (forgot ? email : username).focus();
}

async function post(sendCode: boolean) {
  if (request || (sendCode && (mode === 'login' || send.disabled))) return;
  const account = username.value.trim();
  const address = email.value.trim();
  if (mode === 'register' && (account.length < 3 || account.length > 20 || /\s/.test(account))) {
    notice('用户名需为 3 到 20 个字符，不能包含空格。', true);
    return username.focus();
  }
  if (mode !== 'login' && !email.reportValidity()) return;
  if (mode !== 'login' && !(mode === 'forgot' && sendCode) && (password.value.length < 6 || password.value.length > 64)) {
    notice('密码需为 6 到 64 个字符。', true);
    return password.focus();
  }
  const payload = {
    ...(mode !== 'forgot' && { username: account }),
    ...(mode !== 'login' && { email: address }),
    ...(!(mode === 'forgot' && sendCode) && { password: password.value }),
    ...(mode !== 'login' && !sendCode && { verificationCode: code.value })
  };
  const controller = new AbortController();
  request = controller;
  const timeout = window.setTimeout(() => controller.abort(), 30000);
  notice('');
  updateActions();
  try {
    const response = await fetch(backend + endpoints[mode] + (sendCode ? '/send-code' : ''), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: controller.signal
    });
    const data = await response.json();
    if (request !== controller || !dialog.open) return;
    if (!response.ok) {
      const invalid = mode === 'login' && response.status === 401;
      return notice(invalid ? '用户名、邮箱或密码有误。' : data.error || '操作失败，请重试。', true);
    }
    if (sendCode) {
      resendAt[mode] = Date.now() + 60000;
      notice(data.message || '验证码已发送，请查收邮件。');
      code.focus();
    } else if (mode === 'forgot') {
      openAccount('login', data.message || '密码已重置，请使用新密码登录。');
      username.value = address;
      password.focus();
    } else {
      if (!data.token || !data.user?.uid) return notice('登录信息不完整，请重试。', true);
      setAuthUser(data.user);
      setAuthToken(data.token);
      form.reset();
      if (next || mode === 'register') {
        location.assign(next ?? '/web/');
      } else {
        const session = await refreshSession();
        if (request === controller && (session.state === 'expired' || session.state === 'unavailable')) {
          notice(sessionHint(session.state), true);
        }
      }
    }
  } catch {
    if (request === controller) notice('暂时无法完成请求，请检查网络及浏览器存储设置后重试。', true);
  } finally {
    window.clearTimeout(timeout);
    if (request === controller) {
      request = undefined;
      updateActions();
    }
  }
}

dialog.addEventListener('close', () => {
  resetForm();
  next = null;
});
document.getElementById('account-close')!.addEventListener('click', () => dialog.close());
toggle.addEventListener('click', () => showPassword(password.type === 'password'));
password.addEventListener('input', updateStrength);
form.querySelectorAll<HTMLElement>('[data-mode]').forEach(button => {
  button.addEventListener('click', () => openAccount(button.dataset.mode as Mode));
});
send.addEventListener('click', () => void post(true));
form.addEventListener('submit', event => {
  event.preventDefault();
  void post(false);
});

function closeDrawer() {
  document.getElementById('mobile-drawer')!.classList.remove('is-open');
  document.getElementById('mobile-menu-toggle')!.setAttribute('aria-expanded', 'false');
}

function sessionHint(state: string) {
  if (state === 'expired') return '登录状态已失效，请重新登录。';
  if (state === 'unavailable') return '暂时无法验证登录状态，请刷新重试或重新登录。';
  return '';
}

let checking: Promise<WebSession>;
function refreshSession() {
  const pending = checking = checkWebSession();
  void pending.then(session => {
    if (pending !== checking || session.state === 'changed') return;
    renderNavigation(session.state === 'active' ? session.username : '');
    if (session.state === 'active' && dialog.open) dialog.close();
  });
  return pending;
}

document.querySelectorAll<HTMLElement>('[data-account]').forEach(button => {
  button.addEventListener('click', () => {
    closeDrawer();
    const action = button.dataset.account;
    if (action === 'logout') {
      clearAuthSession();
      renderNavigation();
      refreshSession();
    } else {
      next = null;
      openAccount(action === 'register' ? 'register' : 'login');
    }
  });
});
document.querySelectorAll<HTMLAnchorElement>('a[href="/web/"]').forEach(link => {
  link.addEventListener('click', async event => {
    if (signedIn) return;
    event.preventDefault();
    closeDrawer();
    const session = await checking;
    if (session.state === 'active' && getAuthToken()) location.assign('/web/');
    else {
      next = '/web/';
      openAccount('login', sessionHint(session.state));
    }
  });
});
window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === 'token' || event.key === null)) {
    renderNavigation();
    refreshSession();
  }
});
window.addEventListener('pagehide', () => renderNavigation());
window.addEventListener('pageshow', event => { if (event.persisted) refreshSession(); });
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && signedIn) refreshSession();
});

refreshSession();
const hash = location.hash.slice(1);
const action = hash.split('?', 1)[0];
if (action === 'login' || action === 'register') {
  const options = new URLSearchParams(hash.slice(action.length + 1));
  next = managementDestination(options.get('next'));
  history.replaceState(null, '', '/');
  void checking.then(session => {
    if (session.state === 'active') {
      // Do not bounce between two pages if the profile service is intermittent.
      if (options.get('reason') !== 'unavailable') location.replace(next);
    } else openAccount(action, sessionHint(options.get('reason') || session.state));
  });
}
void fetch(backend + '/api/version', { cache: 'no-store' })
  .then(response => response.json())
  .then(config => {
    if (config.registrationEnabled !== false) return;
    registrationEnabled = false;
    document.querySelectorAll<HTMLElement>('[data-account="register"], [data-mode="register"]').forEach(el => el.hidden = true);
    if (dialog.open && mode === 'register') openAccount('login', '本站暂时关闭注册，请使用已有账号登录。');
  }).catch(() => { /* The registration service also enforces this setting. */ });
