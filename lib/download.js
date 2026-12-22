/**
 * Start export downloads with a stable Person Name - PID filename.
 *
 * Chromium can ignore chrome.downloads.download({ filename }) for blob: URLs
 * and suggest the blob UUID with no extension in the Save As dialog. The popup
 * therefore saves through a same-origin <a download> click, registers the
 * intended name before the download starts, and keeps the blob URL alive until
 * the download finishes or a long timeout elapses.
 */

export const BLOB_REVOKE_DELAY_MS = 15 * 60 * 1000;
export const PENDING_DOWNLOADS_KEY = 'pendingDownloadFilenames';

const EXPORT_FILENAME_RE = /\.(json|md|ged)$/i;
const UUID_FILENAME_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{6,12}(?:\.[A-Za-z0-9]+)?$/i;

/** @type {Map<string, { timeoutId: ReturnType<typeof setTimeout>, cancelSchedule: typeof clearTimeout, revoke: () => void }>} */
const liveDownloads = new Map();

/**
 * @param {unknown} filename
 * @returns {string}
 */
export function basenameFilename(filename) {
  return String(filename ?? '')
    .split(/[/\\]/)
    .pop()
    .trim();
}

/**
 * @param {unknown} filename
 * @returns {boolean}
 */
export function isUuidDownloadFilename(filename) {
  return UUID_FILENAME_RE.test(basenameFilename(filename));
}

/**
 * @param {unknown} filename
 * @returns {string}
 */
export function normalizeExportDownloadFilename(filename) {
  const base = basenameFilename(filename);
  if (!base || !EXPORT_FILENAME_RE.test(base)) {
    throw new Error('Export filename must end with .json, .md, or .ged.');
  }
  return base;
}

/**
 * @param {{ url?: string, finalUrl?: string } | null | undefined} downloadItem
 * @param {Record<string, string> | Map<string, string> | null | undefined} pendingByUrl
 * @returns {string | null}
 */
export function lookupPendingFilename(downloadItem, pendingByUrl) {
  if (!downloadItem || !pendingByUrl) return null;
  const read = (key) => {
    if (!key) return null;
    if (typeof pendingByUrl.get === 'function') return pendingByUrl.get(key) || null;
    return pendingByUrl[key] || null;
  };
  return read(downloadItem.url) || read(downloadItem.finalUrl) || null;
}

/**
 * Suggest the registered export filename when Chrome proposes a blob UUID.
 * @param {{ url?: string, finalUrl?: string, filename?: string } | null | undefined} downloadItem
 * @param {Record<string, string> | Map<string, string> | null | undefined} pendingByUrl
 * @returns {{ filename: string, conflictAction: 'uniquify' } | null}
 */
export function buildFilenameSuggestion(downloadItem, pendingByUrl) {
  const pending = lookupPendingFilename(downloadItem, pendingByUrl);
  if (!pending) return null;
  return {
    filename: normalizeExportDownloadFilename(pending),
    conflictAction: 'uniquify',
  };
}

/**
 * @param {string} url
 */
export function releaseDownloadUrl(url) {
  const live = liveDownloads.get(url);
  if (!live) return;
  live.cancelSchedule(live.timeoutId);
  live.revoke();
  liveDownloads.delete(url);
}

/**
 * @param {object} options
 * @param {string} options.filename
 * @param {string} options.contents
 * @param {string} [options.mime]
 * @param {Document} [options.documentRef]
 * @param {typeof URL} [options.urlApi]
 * @param {{ sendMessage?: Function }} [options.runtime]
 * @param {typeof setTimeout} [options.schedule]
 * @param {typeof clearTimeout} [options.cancelSchedule]
 * @param {number} [options.revokeDelayMs]
 * @returns {Promise<{ filename: string, objectUrl: string, method: 'anchor' }>}
 */
export async function startExportDownload({
  filename,
  contents,
  mime = 'application/octet-stream',
  documentRef = globalThis.document,
  urlApi = globalThis.URL,
  runtime = globalThis.chrome?.runtime,
  schedule = globalThis.setTimeout,
  cancelSchedule = globalThis.clearTimeout,
  revokeDelayMs = BLOB_REVOKE_DELAY_MS,
} = {}) {
  const safeName = normalizeExportDownloadFilename(filename);
  if (!documentRef?.createElement || !documentRef.body) {
    throw new Error('Downloads must start from the extension popup.');
  }
  if (typeof urlApi?.createObjectURL !== 'function') {
    throw new Error('This browser cannot create a download URL.');
  }

  const blob = new Blob([contents ?? ''], { type: mime });
  const objectUrl = urlApi.createObjectURL(blob);

  if (typeof runtime?.sendMessage === 'function') {
    try {
      await runtime.sendMessage({
        type: 'REGISTER_DOWNLOAD_FILENAME',
        url: objectUrl,
        filename: safeName,
      });
    } catch {
      // The anchor download attribute still carries the intended filename.
    }
  }

  const anchor = documentRef.createElement('a');
  anchor.href = objectUrl;
  anchor.download = safeName;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  documentRef.body.appendChild(anchor);
  anchor.click();
  anchor.remove();

  const revoke = () => {
    try {
      urlApi.revokeObjectURL?.(objectUrl);
    } catch {
      // Ignore revoke failures after the download has finished.
    }
    if (typeof runtime?.sendMessage === 'function') {
      Promise.resolve(
        runtime.sendMessage({ type: 'CLEAR_DOWNLOAD_FILENAME', url: objectUrl }),
      ).catch(() => {});
    }
  };

  const timeoutId = schedule(() => {
    releaseDownloadUrl(objectUrl);
  }, revokeDelayMs);

  liveDownloads.set(objectUrl, {
    timeoutId,
    cancelSchedule,
    revoke,
  });

  return { filename: safeName, objectUrl, method: 'anchor' };
}
