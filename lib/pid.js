/**
 * FamilySearch Person ID helpers.
 * Typical PIDs look like XXXX-XXX (4 + hyphen + 3), but older and merged
 * identifiers can be slightly shorter or longer.
 */

const PID_BODY = '[A-Z0-9]{3,8}-[A-Z0-9]{2,5}';
const PID_EXACT = new RegExp(`^${PID_BODY}$`, 'i');
const PID_IN_TEXT = new RegExp(`(?:^|[^A-Z0-9])(${PID_BODY})(?:[^A-Z0-9]|$)`, 'i');

/**
 * @param {unknown} value
 * @returns {string | null}
 */
export function normalizePid(value) {
  if (value == null) return null;
  const raw = String(value).trim().toUpperCase();
  if (!raw) return null;
  const stripped = raw.replace(/^.*[:/]/, (match) =>
    match.includes(':1:') ? match : '',
  );
  const candidate = stripped || raw;
  if (PID_EXACT.test(candidate)) return candidate;
  const ark = raw.match(/4:1:([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i);
  if (ark) return ark[1].toUpperCase();
  const embedded = raw.match(PID_IN_TEXT);
  return embedded ? embedded[1].toUpperCase() : null;
}

/**
 * @param {unknown} value
 * @returns {boolean}
 */
export function isValidPid(value) {
  return Boolean(normalizePid(value) && PID_EXACT.test(String(normalizePid(value))));
}

/**
 * Extract a Person ID from a FamilySearch URL or pasted text.
 * @param {unknown} input
 * @returns {string | null}
 */
export function extractPidFromInput(input) {
  if (input == null) return null;
  const text = String(input).trim();
  if (!text) return null;

  const direct = normalizePid(text);
  if (direct && PID_EXACT.test(text.toUpperCase())) return direct;

  try {
    const url = new URL(text);
    const path = url.pathname;
    const pathMatch = path.match(
      /\/(?:tree\/person(?:\/[a-z-]+)?|tree\/pedigree(?:\/[a-z-]+)?|tree\/person)\/([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i,
    );
    if (pathMatch) return pathMatch[1].toUpperCase();

    const segments = path.split('/').filter(Boolean);
    for (let i = segments.length - 1; i >= 0; i -= 1) {
      const pid = normalizePid(segments[i]);
      if (pid) return pid;
    }

    const ark = `${url.pathname}${url.search}${url.hash}`.match(
      /4:1:([A-Z0-9]{3,8}-[A-Z0-9]{2,5})/i,
    );
    if (ark) return ark[1].toUpperCase();
  } catch {
    // Not a URL; fall through to free-text search.
  }

  return normalizePid(text);
}

/**
 * @param {string | undefined} url
 * @returns {boolean}
 */
export function isFamilySearchUrl(url) {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'www.familysearch.org' || host === 'familysearch.org';
  } catch {
    return false;
  }
}
