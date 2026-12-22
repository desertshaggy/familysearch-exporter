import {
  ACCEPT_FS_JSON,
  BASE_BACKOFF_MS,
  DEFAULT_CONCURRENCY,
  DEFAULT_MIN_INTERVAL_MS,
  MAX_BACKOFF_MS,
  MAX_RETRIES,
} from './constants.js';

export class HttpError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, url?: string, body?: string }} [info]
   */
  constructor(message, info = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = info.status;
    this.url = info.url;
    this.body = info.body;
  }
}

export class CancelledError extends Error {
  constructor(message = 'Export cancelled') {
    super(message);
    this.name = 'CancelledError';
  }
}

/**
 * @param {number} ms
 * @param {(ms: number) => Promise<void>} [sleep]
 */
export function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Parse Retry-After as milliseconds.
 * @param {string | null | undefined} value
 * @param {number} now
 */
export function retryAfterMs(value, now = Date.now()) {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const date = Date.parse(value);
  if (Number.isFinite(date)) return Math.max(0, date - now);
  return null;
}

/**
 * @param {number} attempt 0-based
 * @param {number} [retryAfter]
 */
export function backoffDelay(attempt, retryAfter = null) {
  if (retryAfter != null) return Math.min(MAX_BACKOFF_MS, retryAfter);
  const exp = Math.min(MAX_BACKOFF_MS, BASE_BACKOFF_MS * 2 ** attempt);
  const jitter = Math.floor(exp * 0.1 * Math.random());
  return exp + jitter;
}

function looksLikeHtmlBlock(text, contentType) {
  const type = String(contentType || '').toLowerCase();
  if (type.includes('text/html')) return true;
  const sample = String(text || '').slice(0, 400).toLowerCase();
  return (
    sample.includes('pardon our interruption') ||
    sample.includes('<html') ||
    sample.includes('captcha')
  );
}

/**
 * Polite HTTP client with concurrency, pacing, pause, and exponential backoff.
 * @param {object} options
 */
export function createHttpClient(options = {}) {
  const fetchImpl = options.fetchImpl || globalThis.fetch.bind(globalThis);
  const sleep = options.sleep || defaultSleep;
  const now = options.now || (() => Date.now());
  const concurrency = options.concurrency ?? DEFAULT_CONCURRENCY;
  const minIntervalMs = options.minIntervalMs ?? DEFAULT_MIN_INTERVAL_MS;
  const maxRetries = options.maxRetries ?? MAX_RETRIES;
  const getHeaders = options.getHeaders || (() => ({}));
  const controller = options.controller || null;
  const onRetry = options.onRetry || (() => {});
  const random = options.random || Math.random;

  let active = 0;
  let lastStart = 0;
  let hasStarted = false;
  let paceChain = Promise.resolve();
  /** @type {Array<() => void>} */
  const queue = [];

  function pump() {
    while (active < concurrency && queue.length) {
      const next = queue.shift();
      next?.();
    }
  }

  function schedule(task) {
    return new Promise((resolve, reject) => {
      queue.push(async () => {
        active += 1;
        try {
          resolve(await task());
        } catch (error) {
          reject(error);
        } finally {
          active -= 1;
          pump();
        }
      });
      pump();
    });
  }

  async function pace() {
    const run = paceChain.then(async () => {
      const elapsed = now() - lastStart;
      if (hasStarted && elapsed < minIntervalMs) {
        await sleep(minIntervalMs - elapsed);
      }
      lastStart = now();
      hasStarted = true;
    });
    paceChain = run.catch(() => {});
    await run;
  }

  async function request(url, init = {}) {
    return schedule(async () => {
      let lastError = null;
      for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
        if (controller) await controller.checkpoint();
        await pace();
        if (controller) await controller.checkpoint();

        let response;
        try {
          response = await fetchImpl(url, {
            method: 'GET',
            credentials: 'include',
            redirect: 'manual',
            ...init,
            headers: {
              Accept: ACCEPT_FS_JSON,
              ...getHeaders(),
              ...(init.headers || {}),
            },
          });
        } catch (error) {
          lastError = error;
          if (attempt === maxRetries) break;
          const delay = backoffDelay(attempt);
          onRetry({ url, attempt: attempt + 1, delay, reason: error.message || 'network' });
          await sleep(delay);
          continue;
        }

        const status = response.status;
        if (status === 301 || status === 302 || status === 303 || status === 307 || status === 308) {
          return { response, status, json: null, text: '', empty: true };
        }

        if (status === 204) {
          return { response, status, json: null, text: '', empty: true };
        }

        const text = await response.text();
        const contentType = response.headers?.get?.('content-type') || '';

        if (status === 429 || status === 503 || looksLikeHtmlBlock(text, contentType)) {
          lastError = new HttpError(`FamilySearch throttled or blocked the request (${status})`, {
            status,
            url,
            body: text.slice(0, 300),
          });
          if (attempt === maxRetries) break;
          const retryAfter = retryAfterMs(response.headers?.get?.('retry-after'), now());
          const delay =
            retryAfter != null
              ? Math.min(MAX_BACKOFF_MS, retryAfter)
              : Math.min(
                  MAX_BACKOFF_MS,
                  BASE_BACKOFF_MS * 2 ** attempt + Math.floor(BASE_BACKOFF_MS * 0.1 * random()),
                );
          onRetry({
            url,
            attempt: attempt + 1,
            delay,
            reason: status === 429 ? '429' : status === 503 ? '503' : 'blocked',
          });
          await sleep(delay);
          continue;
        }

        if (status === 401 || status === 403) {
          throw new HttpError('FamilySearch session is missing or expired', {
            status,
            url,
            body: text.slice(0, 300),
          });
        }

        if (status >= 500) {
          lastError = new HttpError(`FamilySearch server error (${status})`, {
            status,
            url,
            body: text.slice(0, 300),
          });
          if (attempt === maxRetries) break;
          const delay = backoffDelay(attempt);
          onRetry({ url, attempt: attempt + 1, delay, reason: String(status) });
          await sleep(delay);
          continue;
        }

        if (!response.ok && status !== 404 && status !== 410) {
          throw new HttpError(`FamilySearch request failed (${status})`, {
            status,
            url,
            body: text.slice(0, 300),
          });
        }

        let json = null;
        if (text) {
          try {
            json = JSON.parse(text);
          } catch {
            throw new HttpError('FamilySearch returned a non-JSON response', {
              status,
              url,
              body: text.slice(0, 300),
            });
          }
        }

        return { response, status, json, text, empty: !text };
      }

      throw lastError || new HttpError('FamilySearch request failed', { url });
    });
  }

  return {
    request,
    get concurrency() {
      return concurrency;
    },
    get minIntervalMs() {
      return minIntervalMs;
    },
  };
}

/**
 * Cooperative pause / resume / cancel controller.
 */
export function createJobController() {
  let paused = false;
  let cancelled = false;
  /** @type {Array<() => void>} */
  let waiters = [];

  function release() {
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  }

  return {
    pause() {
      paused = true;
    },
    resume() {
      paused = false;
      release();
    },
    cancel() {
      cancelled = true;
      paused = false;
      release();
    },
    get paused() {
      return paused;
    },
    get cancelled() {
      return cancelled;
    },
    async checkpoint() {
      if (cancelled) throw new CancelledError();
      while (paused && !cancelled) {
        await new Promise((resolve) => waiters.push(resolve));
      }
      if (cancelled) throw new CancelledError();
    },
  };
}
