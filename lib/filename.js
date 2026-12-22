/**
 * Build a filesystem-safe download name from the starting person.
 * Example: "Jane Doe - XXXX-XXX.json"
 */

const UNSAFE_FILENAME_CHARS = /[<>:"/\\|?*\u0000-\u001f]/g;

/**
 * @param {unknown} value
 * @returns {string}
 */
export function sanitizeFilenamePart(value) {
  return String(value ?? '')
    .normalize('NFC')
    .replace(UNSAFE_FILENAME_CHARS, ' ')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .trim();
}

/**
 * @param {unknown} name
 * @param {unknown} pid
 * @returns {boolean}
 */
function isUsablePersonName(name, pid) {
  const cleaned = sanitizeFilenamePart(name);
  if (!cleaned) return false;
  const upper = cleaned.toUpperCase();
  if (upper === 'UNKNOWN' || upper === 'UNKNOWN PERSON') return false;
  if (pid && upper === String(pid).trim().toUpperCase()) return false;
  return true;
}

/**
 * @param {{ rootName?: string | null, rootPid?: string | null, metadata?: { rootName?: string | null, rootPid?: string | null } }} source
 * @param {string} extension file extension without the leading dot
 * @returns {string}
 */
export function buildExportFilename(source, extension) {
  const metadata = source?.metadata || source || {};
  const pid = sanitizeFilenamePart(metadata.rootPid) || 'familysearch';
  const ext = String(extension || '')
    .replace(/^\./, '')
    .replace(UNSAFE_FILENAME_CHARS, '')
    .trim() || 'txt';

  if (!isUsablePersonName(metadata.rootName, pid)) {
    return `${pid}.${ext}`;
  }

  const name = sanitizeFilenamePart(metadata.rootName).slice(0, 80).trim();
  if (!name) return `${pid}.${ext}`;
  return `${name} - ${pid}.${ext}`;
}
