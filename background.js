import { createFamilySearchAdapter } from './lib/adapter.js';
import { ACCEPT_FS_JSON } from './lib/constants.js';
import {
  PENDING_DOWNLOADS_KEY,
  buildFilenameSuggestion,
  normalizeExportDownloadFilename,
} from './lib/download.js';
import { createHttpClient, createJobController } from './lib/http.js';
import { runExportJob } from './lib/job.js';
import { extractPidFromInput, isFamilySearchUrl } from './lib/pid.js';
import { describeSession, readSessionToken } from './lib/session.js';

const STATE_KEY = 'exportState';

/** @type {ReturnType<typeof createJobController> | null} */
let controller = null;
let running = false;
/** @type {Map<string, string>} */
const pendingDownloadFilenames = new Map();

async function readPendingDownloadFilenames() {
  if (!chrome.storage?.session) return {};
  const stored = await chrome.storage.session.get(PENDING_DOWNLOADS_KEY);
  return stored[PENDING_DOWNLOADS_KEY] || {};
}

async function rememberDownloadFilename(url, filename) {
  const safeName = normalizeExportDownloadFilename(filename);
  pendingDownloadFilenames.set(url, safeName);
  const map = await readPendingDownloadFilenames();
  map[url] = safeName;
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [PENDING_DOWNLOADS_KEY]: map });
  }
  return safeName;
}

async function forgetDownloadFilename(url) {
  if (!url) return;
  pendingDownloadFilenames.delete(url);
  const map = await readPendingDownloadFilenames();
  if (!(url in map)) return;
  delete map[url];
  if (chrome.storage?.session) {
    await chrome.storage.session.set({ [PENDING_DOWNLOADS_KEY]: map });
  }
}

chrome.downloads.onDeterminingFilename.addListener((item, suggest) => {
  const memoryHit =
    pendingDownloadFilenames.get(item.url) || pendingDownloadFilenames.get(item.finalUrl);
  if (memoryHit) {
    suggest({ filename: memoryHit, conflictAction: 'uniquify' });
    return;
  }

  readPendingDownloadFilenames()
    .then((map) => {
      const suggestion = buildFilenameSuggestion(item, map);
      if (suggestion) suggest(suggestion);
      else suggest();
    })
    .catch(() => suggest());
  return true;
});

chrome.downloads.onChanged.addListener((delta) => {
  if (delta.state?.current !== 'complete' && delta.state?.current !== 'interrupted') return;
  chrome.downloads.search({ id: delta.id }).then(async (items) => {
    const item = items?.[0];
    const url = item?.url || item?.finalUrl;
    if (!url) return;
    await forgetDownloadFilename(url);
    chrome.runtime.sendMessage({ type: 'DOWNLOAD_FINISHED', url }).catch(() => {});
  }).catch(() => {});
});

function emptyState() {
  return {
    progress: {
      status: 'idle',
      phase: 'idle',
      currentGeneration: 0,
      peopleFetched: 0,
      peopleTotal: 0,
      sourcesFetched: 0,
      errors: 0,
      retries: 0,
      message: '',
    },
    model: null,
    session: { signedIn: false, reason: null, user: null },
    detectedPid: null,
  };
}

async function loadState() {
  const stored = await chrome.storage.local.get(STATE_KEY);
  return stored[STATE_KEY] || emptyState();
}

async function saveState(patch) {
  const current = await loadState();
  const next = { ...current, ...patch };
  await chrome.storage.local.set({ [STATE_KEY]: next });
  chrome.runtime.sendMessage({ type: 'STATE_UPDATED', state: publicState(next) }).catch(() => {});
  return next;
}

function publicState(state) {
  return {
    progress: state.progress,
    session: state.session,
    detectedPid: state.detectedPid,
    hasResults: Boolean(state.model?.persons?.length),
    partial: Boolean(state.model?.metadata?.partial),
    rootPid: state.model?.metadata?.rootPid || null,
    rootName: state.model?.metadata?.rootName || null,
    counts: state.model
      ? {
          persons: state.model.persons?.length || 0,
          sources: Object.keys(state.model.sourcesIndex || {}).length,
          gaps: state.model.researchGaps?.length || 0,
        }
      : null,
  };
}

async function findFamilySearchTab() {
  const tabs = await chrome.tabs.query({
    url: ['https://www.familysearch.org/*', 'https://familysearch.org/*'],
  });
  const active = tabs.find((tab) => tab.active) || tabs[0];
  return active || null;
}

async function ensureContentScript(tabId) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'GET_PAGE_CONTEXT' });
    return true;
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId },
        files: ['content.js'],
      });
      return true;
    } catch {
      return false;
    }
  }
}

function headersToObject(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  return { ...headers };
}

function makeResponse({ status, headers, text }) {
  const headerMap = new Headers(headers || {});
  return {
    status,
    ok: status >= 200 && status < 300,
    headers: headerMap,
    async text() {
      return text || '';
    },
  };
}

async function createTransport(token) {
  const tab = await findFamilySearchTab();
  if (tab?.id) await ensureContentScript(tab.id);

  return async function fetchImpl(url, init = {}) {
    const headers = {
      Accept: ACCEPT_FS_JSON,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headersToObject(init.headers),
    };

    if (tab?.id) {
      try {
        const result = await chrome.tabs.sendMessage(tab.id, {
          type: 'FS_FETCH',
          url,
          headers,
        });
        if (result?.ok) {
          return makeResponse(result);
        }
      } catch {
        // Fall through to the service-worker fetch.
      }
    }

    const response = await fetch(url, {
      method: 'GET',
      credentials: 'include',
      redirect: 'manual',
      headers,
    });
    const text = await response.text();
    return makeResponse({
      status: response.status,
      headers: response.headers,
      text,
    });
  };
}

async function detectPidFromActiveTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.url && isFamilySearchUrl(tab.url)) {
    const fromUrl = extractPidFromInput(tab.url);
    if (fromUrl) return fromUrl;
    if (tab.id) {
      await ensureContentScript(tab.id);
      try {
        const context = await chrome.tabs.sendMessage(tab.id, { type: 'GET_PAGE_CONTEXT' });
        if (context?.pid) return context.pid;
      } catch {
        // Ignore content-script misses.
      }
    }
  }
  const fsTab = await findFamilySearchTab();
  if (fsTab?.url) return extractPidFromInput(fsTab.url);
  return null;
}

async function probeSession() {
  const token = await readSessionToken(chrome.cookies);
  const detectedPid = await detectPidFromActiveTab();
  if (!token) {
    const session = describeSession(null);
    await saveState({ session: { ...session, user: null }, detectedPid });
    return { session: { ...session, user: null }, detectedPid, token: null };
  }

  try {
    const fetchImpl = await createTransport(token);
    const http = createHttpClient({
      fetchImpl,
      minIntervalMs: 120,
      concurrency: 1,
      getHeaders: () => ({
        Accept: ACCEPT_FS_JSON,
        Authorization: `Bearer ${token}`,
      }),
    });
    const adapter = createFamilySearchAdapter(http);
    const user = await adapter.getCurrentUser();
    const session = user
      ? { signedIn: true, reason: null, user }
      : describeSession(token, { ok: false, status: 401 });
    await saveState({ session, detectedPid });
    return { session, detectedPid, token };
  } catch (error) {
    const session = describeSession(token, { ok: false, status: error.status || 0 });
    if (error.status === 401 || error.status === 403) {
      session.reason =
        'You are not signed in to FamilySearch. Open familysearch.org, sign in, then try again.';
    }
    await saveState({ session: { ...session, user: null }, detectedPid });
    return { session: { ...session, user: null }, detectedPid, token };
  }
}

async function startExport(options) {
  if (running) {
    throw new Error('An export is already running.');
  }
  const probe = await probeSession();
  if (!probe.session.signedIn) {
    throw new Error(
      probe.session.reason ||
        'You are not signed in to FamilySearch. Open familysearch.org, sign in, then try again.',
    );
  }

  running = true;
  controller = createJobController();
  await saveState({
    model: null,
    progress: {
      status: 'running',
      phase: 'session',
      currentGeneration: 0,
      peopleFetched: 0,
      peopleTotal: 0,
      sourcesFetched: 0,
      errors: 0,
      retries: 0,
      message: 'Starting export…',
    },
  });

  const fetchImpl = await createTransport(probe.token);
  const http = createHttpClient({
    fetchImpl,
    controller,
    getHeaders: () => ({
      Accept: ACCEPT_FS_JSON,
      ...(probe.token ? { Authorization: `Bearer ${probe.token}` } : {}),
    }),
    onRetry: async (info) => {
      const state = await loadState();
      const retries = (state.progress?.retries || 0) + 1;
      await saveState({
        progress: {
          ...state.progress,
          retries,
          message: `Retry ${info.attempt} after ${info.reason} (${Math.round(info.delay / 1000)}s)`,
        },
      });
    },
  });
  const adapter = createFamilySearchAdapter(http);

  try {
    const result = await runExportJob(options, adapter, {
      controller,
      onProgress: async (progress) => {
        const status = controller?.paused ? 'paused' : progress.status;
        await saveState({ progress: { ...progress, status } });
      },
    });
    await saveState({
      model: result.model,
      progress: result.progress,
    });
    return publicState(await loadState());
  } finally {
    running = false;
    controller = null;
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  (async () => {
    switch (message?.type) {
      case 'GET_STATE': {
        const state = await loadState();
        sendResponse({ ok: true, state: publicState(state) });
        break;
      }
      case 'PROBE_SESSION': {
        const result = await probeSession();
        sendResponse({ ok: true, ...result, state: publicState(await loadState()) });
        break;
      }
      case 'START_EXPORT': {
        startExport(message.options).catch(async (error) => {
          const state = await loadState();
          await saveState({
            progress: {
              ...state.progress,
              status: 'error',
              message: error.message,
            },
          });
        });
        sendResponse({ ok: true });
        break;
      }
      case 'PAUSE_EXPORT': {
        controller?.pause();
        const state = await loadState();
        await saveState({
          progress: { ...state.progress, status: 'paused', message: 'Paused.' },
        });
        sendResponse({ ok: true });
        break;
      }
      case 'RESUME_EXPORT': {
        controller?.resume();
        const state = await loadState();
        await saveState({
          progress: { ...state.progress, status: 'running', message: 'Resumed.' },
        });
        sendResponse({ ok: true });
        break;
      }
      case 'CANCEL_EXPORT': {
        controller?.cancel();
        sendResponse({ ok: true });
        break;
      }
      case 'GET_EXPORT_MODEL': {
        const state = await loadState();
        sendResponse({ ok: true, model: state.model });
        break;
      }
      case 'REGISTER_DOWNLOAD_FILENAME': {
        const filename = await rememberDownloadFilename(message.url, message.filename);
        sendResponse({ ok: true, filename });
        break;
      }
      case 'CLEAR_DOWNLOAD_FILENAME': {
        await forgetDownloadFilename(message.url);
        sendResponse({ ok: true });
        break;
      }
      default:
        sendResponse({ ok: false, error: 'Unknown message' });
    }
  })().catch((error) => {
    sendResponse({ ok: false, error: error.message });
  });
  return true;
});
