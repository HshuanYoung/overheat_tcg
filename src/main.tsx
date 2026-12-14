import { checkWebSession, managementDestination } from './webSession';
import { getAuthToken } from './auth';

// The static host may serve the explicit directory index on a deep link.
const { pathname, search, hash } = window.location;
if (pathname.endsWith('/index.html')) {
  window.history.replaceState(window.history.state, '', pathname.slice(0, -'index.html'.length) + search + hash);
}

const root = document.getElementById('root')!;
function signIn(reason: string) {
  root.hidden = true;
  const next = managementDestination(location.pathname + location.search + location.hash);
  location.replace('/#login?' + new URLSearchParams({ next, reason }));
}

// Never carry a mounted inventory, draft or purchase into another player's session.
window.addEventListener('web-session-expired', () => signIn('expired'));
window.addEventListener('storage', event => {
  if (event.storageArea === localStorage && (event.key === 'token' || event.key === null)) {
    root.hidden = true;
    if (getAuthToken()) location.reload();
    else location.replace('/');
  }
});
window.addEventListener('pagehide', () => { root.hidden = true; });
window.addEventListener('pageshow', event => {
  if (event.persisted) location.reload();
});

async function start() {
  const session = await checkWebSession();
  if (session.state === 'changed') return location.reload();
  if (session.state !== 'active') return signIn(session.state);
  // Static hosts serve the same minimal entry for every management URL.
  // Only fetch and mount the management app after the server confirms the session.
  const token = getAuthToken();
  try {
    const { mountManagement } = await import('./App');
    if (!token || getAuthToken() !== token) return location.reload();
    root.removeAttribute('role');
    mountManagement(root);
  } catch {
    root.textContent = '网页管理加载失败，请刷新重试。';
    const home = document.createElement('a');
    home.href = '/';
    home.textContent = '返回官网';
    root.append(home);
  }
}
void start();
