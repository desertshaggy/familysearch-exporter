import { FS_ORIGINS, SESSION_COOKIE } from './constants.js';

/**
 * @typedef {{ signedIn: boolean, token: string | null, reason: string | null }} SessionStatus
 */

/**
 * Read the FamilySearch session cookie via the Chrome cookies API.
 * The cookie is often HttpOnly, so page scripts cannot see it.
 * @param {{ get: Function }} cookiesApi
 * @returns {Promise<string | null>}
 */
export async function readSessionToken(cookiesApi) {
  if (!cookiesApi?.get) return null;
  for (const origin of FS_ORIGINS) {
    try {
      const cookie = await cookiesApi.get({ url: `${origin}/`, name: SESSION_COOKIE });
      if (cookie?.value) return decodeURIComponent(cookie.value);
    } catch {
      // Try the next origin.
    }
  }
  try {
    const all = await cookiesApi.getAll?.({ name: SESSION_COOKIE });
    const match = (all || []).find((cookie) =>
      String(cookie.domain || '').includes('familysearch.org'),
    );
    if (match?.value) return decodeURIComponent(match.value);
  } catch {
    // Ignore cookie enumeration failures.
  }
  return null;
}

/**
 * @param {string | null} token
 * @param {{ ok: boolean, status?: number }} [probe]
 * @returns {SessionStatus}
 */
export function describeSession(token, probe) {
  if (!token && !probe?.ok) {
    return {
      signedIn: false,
      token: null,
      reason:
        'You are not signed in to FamilySearch. Open familysearch.org, sign in, then try again.',
    };
  }
  if (probe && !probe.ok) {
    if (probe.status === 401 || probe.status === 403) {
      return {
        signedIn: false,
        token,
        reason:
          'FamilySearch rejected this browser session. Sign in again on familysearch.org, then retry.',
      };
    }
    return {
      signedIn: false,
      token,
      reason: `Could not confirm the FamilySearch session (HTTP ${probe.status || 'error'}).`,
    };
  }
  return { signedIn: true, token, reason: null };
}
