import { serializeJsonExport } from './lib/export-json.js';
import { buildMarkdownDossier } from './lib/export-markdown.js';
import { buildGedcom } from './lib/export-gedcom.js';
import { extractPidFromInput } from './lib/pid.js';
import { formatPeopleProgress, normalizePeopleProgress } from './lib/progress.js';
import { buildExportFilename } from './lib/filename.js';
import { releaseDownloadUrl, startExportDownload } from './lib/download.js';

const els = {
  form: document.getElementById('exportForm'),
  pidInput: document.getElementById('pidInput'),
  pidHint: document.getElementById('pidHint'),
  detectBtn: document.getElementById('detectBtn'),
  generations: document.getElementById('generations'),
  genValue: document.getElementById('genValue'),
  directOnly: document.getElementById('directOnly'),
  includeMemories: document.getElementById('includeMemories'),
  startBtn: document.getElementById('startBtn'),
  sessionBanner: document.getElementById('sessionBanner'),
  progressCard: document.getElementById('progressCard'),
  statusPill: document.getElementById('statusPill'),
  progressMessage: document.getElementById('progressMessage'),
  statGeneration: document.getElementById('statGeneration'),
  statPeople: document.getElementById('statPeople'),
  progressBar: document.getElementById('progressBar'),
  statSources: document.getElementById('statSources'),
  statErrors: document.getElementById('statErrors'),
  pauseBtn: document.getElementById('pauseBtn'),
  resumeBtn: document.getElementById('resumeBtn'),
  cancelBtn: document.getElementById('cancelBtn'),
  exportCard: document.getElementById('exportCard'),
  exportSummary: document.getElementById('exportSummary'),
  exportJson: document.getElementById('exportJson'),
  exportMd: document.getElementById('exportMd'),
  exportGed: document.getElementById('exportGed'),
};

function send(message) {
  return chrome.runtime.sendMessage(message);
}

function setBanner(text, kind) {
  if (!text) {
    els.sessionBanner.classList.add('hidden');
    return;
  }
  els.sessionBanner.textContent = text;
  els.sessionBanner.classList.remove('hidden', 'error', 'ok');
  if (kind) els.sessionBanner.classList.add(kind);
}

function renderState(state) {
  const progress = state?.progress || {};
  const running = progress.status === 'running' || progress.status === 'paused';
  els.progressCard.classList.toggle('hidden', progress.status === 'idle' && !state?.hasResults);
  els.statusPill.textContent = progress.status || 'idle';
  els.progressMessage.textContent = progress.message || 'Waiting to start.';
  els.statGeneration.textContent = String(progress.currentGeneration ?? 0);
  const people = normalizePeopleProgress(progress.peopleFetched, progress.peopleTotal);
  els.statPeople.textContent = formatPeopleProgress(people.peopleFetched, people.peopleTotal);
  els.progressBar.style.width = `${people.peoplePercent}%`;
  els.statSources.textContent = String(progress.sourcesFetched || 0);
  els.statErrors.textContent = `${progress.errors || 0} / ${progress.retries || 0}`;

  els.pauseBtn.classList.toggle('hidden', progress.status !== 'running');
  els.resumeBtn.classList.toggle('hidden', progress.status !== 'paused');
  els.cancelBtn.disabled = !running;
  els.startBtn.disabled = running;
  els.detectBtn.disabled = running;

  if (state?.session && !state.session.signedIn && state.session.reason) {
    setBanner(state.session.reason, 'error');
  } else if (state?.session?.signedIn) {
    const name = state.session.user?.displayName;
    setBanner(name ? `Signed in as ${name}.` : 'FamilySearch session is active.', 'ok');
  }

  if (state?.detectedPid && !els.pidInput.value) {
    els.pidInput.value = state.detectedPid;
    els.pidHint.textContent = `Detected ${state.detectedPid} from the FamilySearch tab.`;
  }

  const canExport = Boolean(state?.hasResults);
  els.exportCard.classList.toggle('hidden', !canExport);
  if (canExport) {
    const counts = state.counts || {};
    els.exportSummary.textContent = `${state.rootName || state.rootPid}: ${counts.persons || 0} people, ${counts.sources || 0} sources, ${counts.gaps || 0} research gaps${state.partial ? ' (partial)' : ''}.`;
  }
}

async function refresh() {
  const response = await send({ type: 'GET_STATE' });
  if (response?.state) renderState(response.state);
}

async function probe() {
  const response = await send({ type: 'PROBE_SESSION' });
  if (response?.state) renderState(response.state);
  if (response?.detectedPid && !els.pidInput.value) {
    els.pidInput.value = response.detectedPid;
  }
}

async function download(filename, contents, mime) {
  try {
    await startExportDownload({ filename, contents, mime });
  } catch (error) {
    setBanner(error.message || 'Could not download the export.', 'error');
  }
}

async function loadModel() {
  const response = await send({ type: 'GET_EXPORT_MODEL' });
  if (!response?.model) throw new Error('No export is available yet.');
  return response.model;
}

els.generations.addEventListener('input', () => {
  els.genValue.textContent = els.generations.value;
});

els.detectBtn.addEventListener('click', async () => {
  await probe();
});

els.form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const pid = extractPidFromInput(els.pidInput.value);
  if (!pid) {
    setBanner('Enter a valid FamilySearch Person ID, such as XXXX-XXX.', 'error');
    return;
  }
  els.pidInput.value = pid;
  const response = await send({
    type: 'START_EXPORT',
    options: {
      rootPid: pid,
      generations: Number(els.generations.value),
      directAncestorsOnly: els.directOnly.checked,
      includeMemories: els.includeMemories.checked,
    },
  });
  if (!response?.ok) {
    setBanner(response?.error || 'Could not start the export.', 'error');
  }
  await refresh();
});

els.pauseBtn.addEventListener('click', () => send({ type: 'PAUSE_EXPORT' }).then(refresh));
els.resumeBtn.addEventListener('click', () => send({ type: 'RESUME_EXPORT' }).then(refresh));
els.cancelBtn.addEventListener('click', () => send({ type: 'CANCEL_EXPORT' }).then(refresh));

els.exportJson.addEventListener('click', async () => {
  const model = await loadModel();
  await download(buildExportFilename(model, 'json'), serializeJsonExport(model), 'application/json');
});

els.exportMd.addEventListener('click', async () => {
  const model = await loadModel();
  await download(buildExportFilename(model, 'md'), buildMarkdownDossier(model), 'text/markdown');
});

els.exportGed.addEventListener('click', async () => {
  const model = await loadModel();
  await download(buildExportFilename(model, 'ged'), buildGedcom(model), 'text/plain');
});

chrome.runtime.onMessage.addListener((message) => {
  if (message?.type === 'STATE_UPDATED' && message.state) {
    renderState(message.state);
  }
  if (message?.type === 'DOWNLOAD_FINISHED' && message.url) {
    releaseDownloadUrl(message.url);
  }
});

await probe();
await refresh();
