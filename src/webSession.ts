import { clearAuthSession, getAuthToken, getAuthUser } from './auth';
import { managementPages } from './lib/webPages';

// Only return to known management pages. Never navigate to a URL supplied verbatim.
export function managementDestination(value: string | null) {
  if (!value) return '/web/';
  const path = value.split(/[?#]/, 1)[0].replace(/\/index\.html$/, '/').replace(/\/$/, '');
  return managementPages.includes(path) ? value : '/web/';
}

export type WebSession =
  | { state: 'active'; username: string }
  | { state: 'guest' | 'expired' | 'unavailable' | 'changed' };

export async function checkWebSession(backend = import.meta.env.VITE_BACKEND_URL || ''): Promise<WebSession> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const token = getAuthToken();
    if (!token) return { state: 'guest' };
    let user;
    try { user = getAuthUser(); } catch { /* Invalid local session. */ }
    if (!user?.uid) {
      clearAuthSession();
      return { state: 'expired' };
    }
    const response = await fetch(`${backend}/api/user/profile`, {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal: controller.signal
    });
    const profile = response.ok ? await response.json() : null;
    if (getAuthToken() !== token) return { state: 'changed' };
    if (!response.ok && response.status !== 401 && response.status !== 403) return { state: 'unavailable' };
    if (!profile?.uid || String(profile.uid) !== String(user.uid)) {
      clearAuthSession();
      return { state: 'expired' };
    }
    return { state: 'active', username: user.username || user.displayName || '玩家' };
  } catch {
    return { state: 'unavailable' };
  } finally {
    clearTimeout(timeout);
  }
}
