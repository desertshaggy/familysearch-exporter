import {
  ANCESTRY_MAX_GENERATIONS,
  DEFAULT_GENERATIONS,
  MAX_GENERATIONS,
  MIN_GENERATIONS,
  PERSON_URL,
} from './constants.js';
import { CancelledError } from './http.js';
import {
  collectPedigree,
  generationFromAhnentafel,
  remapAhnentafel,
} from './pedigree.js';
import { filterAttachedSources, resourceId } from './parsers.js';
import { buildSourcesIndex } from './export-json.js';
import { buildResearchGaps } from './research-gaps.js';
import { normalizePid } from './pid.js';
import { collectFamilyMemberPids, normalizePeopleProgress } from './progress.js';

function clampGenerations(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return DEFAULT_GENERATIONS;
  return Math.min(MAX_GENERATIONS, Math.max(MIN_GENERATIONS, Math.round(n)));
}

function unique(list) {
  return [...new Set((list || []).filter(Boolean))];
}

function mergeSources(primary, secondary) {
  const byId = new Map();
  for (const source of [...(primary || []), ...(secondary || [])]) {
    if (!source?.sourceId) continue;
    const existing = byId.get(source.sourceId);
    if (!existing) {
      byId.set(source.sourceId, { ...source });
      continue;
    }
    byId.set(source.sourceId, {
      ...existing,
      ...source,
      title: source.title || existing.title,
      citation: source.citation || existing.citation,
      url: source.url || existing.url,
      tags: unique([...(existing.tags || []), ...(source.tags || [])]),
      linkedFacts: unique([...(existing.linkedFacts || []), ...(source.linkedFacts || [])]),
      reasonToBelieve: source.reasonToBelieve || existing.reasonToBelieve,
      notes: unique([...(existing.notes || []), ...(source.notes || [])]),
      modifiedDate: source.modifiedDate || existing.modifiedDate,
    });
  }
  return [...byId.values()];
}

function emptyProgress() {
  return {
    status: 'idle',
    phase: 'idle',
    currentGeneration: 0,
    peopleFetched: 0,
    peopleTotal: 0,
    sourcesFetched: 0,
    errors: 0,
    retries: 0,
    message: '',
  };
}

/**
 * Discover ancestor parent links, preferring batched ancestry queries and
 * falling back to per-person parent reads.
 */
async function discoverParentGraph(adapter, rootPid, generations, hooks) {
  /** @type {Map<string, { fatherPid: string | null, motherPid: string | null }>} */
  const parents = new Map();
  /** @type {Map<string, object>} */
  const stubs = new Map();

  async function loadHop(pid, remaining, rootAhn) {
    await hooks.checkpoint();
    const gens = Math.min(ANCESTRY_MAX_GENERATIONS, remaining);
    hooks.onProgress({
      phase: 'pedigree',
      currentGeneration: generationFromAhnentafel(rootAhn),
      message: `Reading ancestry for ${pid} (${gens} generation${gens === 1 ? '' : 's'})`,
    });
    const ancestry = await adapter.getAncestry(pid, gens);
    const localParents = ancestry.parentsByPid || new Map();

    for (const person of ancestry.persons) {
      stubs.set(person.pid, person);
      const local = localParents.get(person.pid);
      if (local && (local.fatherPid || local.motherPid)) {
        parents.set(person.pid, {
          fatherPid: local.fatherPid || parents.get(person.pid)?.fatherPid || null,
          motherPid: local.motherPid || parents.get(person.pid)?.motherPid || null,
        });
      }
    }

    for (const rel of ancestry.relationships || []) {
      const child = resourceId(rel.child);
      if (!child) continue;
      const parsed = {
        fatherPid: null,
        motherPid: null,
      };
      const p1 = resourceId(rel.parent1);
      const p2 = resourceId(rel.parent2);
      const s1 = stubs.get(p1)?.sex;
      const s2 = stubs.get(p2)?.sex;
      if (s1 === 'Male') parsed.fatherPid = p1;
      else if (s1 === 'Female') parsed.motherPid = p1;
      if (s2 === 'Male') parsed.fatherPid = parsed.fatherPid || p2;
      else if (s2 === 'Female') parsed.motherPid = parsed.motherPid || p2;
      if (!parsed.fatherPid && p1 && p1 !== parsed.motherPid) parsed.fatherPid = p1;
      if (!parsed.motherPid && p2 && p2 !== parsed.fatherPid) parsed.motherPid = p2;
      parents.set(child, {
        fatherPid: parsed.fatherPid || parents.get(child)?.fatherPid || null,
        motherPid: parsed.motherPid || parents.get(child)?.motherPid || null,
      });
    }

    if (remaining > ANCESTRY_MAX_GENERATIONS) {
      const frontier = ancestry.persons.filter(
        (person) => generationFromAhnentafel(person.ascendancyNumber) === ANCESTRY_MAX_GENERATIONS,
      );
      const seen = new Set();
      for (const person of frontier) {
        if (seen.has(person.pid)) continue;
        seen.add(person.pid);
        const localAhn = person.ascendancyNumber || 1;
        const globalAhn = remapAhnentafel(rootAhn, localAhn);
        await loadHop(person.pid, remaining - ANCESTRY_MAX_GENERATIONS, globalAhn);
      }
    }
  }

  try {
    await loadHop(rootPid, generations, 1);
  } catch (error) {
    if (error instanceof CancelledError) throw error;
    hooks.onError(`Ancestry batch lookup failed (${error.message}); walking parents instead.`);
  }

  return {
    stubs,
    async getParents(pid) {
      const cached = parents.get(pid);
      if (cached?.fatherPid && cached?.motherPid) return cached;
      const fetched = await adapter.getParents(pid);
      const value = {
        fatherPid: fetched.fatherPid || cached?.fatherPid || null,
        motherPid: fetched.motherPid || cached?.motherPid || null,
      };
      parents.set(pid, value);
      for (const person of fetched.people || []) stubs.set(person.pid, person);
      return value;
    },
  };
}

async function fetchPersonBundle(adapter, pid, options, hooks) {
  await hooks.checkpoint();
  const bundle = {
    pid,
    person: null,
    sources: [],
    notes: [],
    memories: [],
    families: null,
  };

  try {
    const detail = await adapter.getPerson(pid);
    bundle.person = detail.person;
    bundle.sources = detail.sources || [];
    if (detail.person?.notes?.length) bundle.notes = detail.person.notes;
  } catch (error) {
    hooks.onError(`Could not read person ${pid}: ${error.message}`);
  }

  try {
    const sources = await adapter.getSources(pid);
    bundle.sources = mergeSources(bundle.sources, sources);
  } catch (error) {
    hooks.onError(`Could not read sources for ${pid}: ${error.message}`);
  }

  try {
    const notes = await adapter.getNotes(pid);
    if (notes.length) bundle.notes = notes;
  } catch (error) {
    hooks.onError(`Could not read notes for ${pid}: ${error.message}`);
  }

  if (options.includeMemories) {
    try {
      bundle.memories = await adapter.getMemories(pid);
    } catch (error) {
      hooks.onError(`Could not read memories for ${pid}: ${error.message}`);
    }
  }

  if (!options.directAncestorsOnly) {
    try {
      bundle.families = await adapter.getFamilies(pid);
    } catch (error) {
      hooks.onError(`Could not read family group for ${pid}: ${error.message}`);
    }
  }

  hooks.onPerson(bundle);
  return bundle;
}

function toExportPerson(bundle, pedigreePerson, role) {
  const person = bundle.person || {};
  const families = bundle.families;
  return {
    pid: bundle.pid,
    fullName: person.fullName || bundle.pid,
    givenName: person.givenName || null,
    surname: person.surname || null,
    sex: person.sex || 'Unknown',
    living: Boolean(person.living),
    generations: pedigreePerson?.generations || [],
    ahnentafelNumbers: pedigreePerson?.ahnentafelNumbers || [],
    lifespan: person.lifespan || null,
    vitals: person.vitals || {
      birth: { date: {}, place: {} },
      christening: { date: {}, place: {} },
      death: { date: {}, place: {} },
      burial: { date: {}, place: {} },
    },
    otherFacts: person.otherFacts || [],
    parentPids: {
      father: pedigreePerson?.fatherPid || families?.fatherPid || null,
      mother: pedigreePerson?.motherPid || families?.motherPid || null,
    },
    spousePids: families?.spousePids || [],
    childPids: families?.childPids || [],
    marriages: families?.marriages || [],
    familySearchUrl: person.familySearchUrl || PERSON_URL(bundle.pid),
    notes: bundle.notes || [],
    sources: filterAttachedSources(bundle.sources),
    memories: bundle.memories || [],
    role,
  };
}

/**
 * Run a full or partial ancestry export.
 *
 * @param {object} options
 * @param {ReturnType<import('./adapter.js').createFamilySearchAdapter>} adapter
 * @param {object} hooks
 */
export async function runExportJob(options, adapter, hooks = {}) {
  const rootPid = normalizePid(options.rootPid);
  if (!rootPid) throw new Error('Enter a valid FamilySearch Person ID, such as XXXX-XXX.');

  const generations = clampGenerations(options.generations);
  const jobOptions = {
    rootPid,
    generations,
    directAncestorsOnly: options.directAncestorsOnly !== false,
    includeMemories: options.includeMemories !== false,
  };

  const progress = emptyProgress();
  progress.status = 'running';
  const errors = [];
  const bundles = new Map();

  const report = (patch = {}) => {
    Object.assign(progress, patch);
    Object.assign(progress, normalizePeopleProgress(progress.peopleFetched, progress.peopleTotal));
    hooks.onProgress?.({ ...progress, errors: errors.length, retries: progress.retries });
  };

  const ancestorIds = () => new Set(pedigree ? [...pedigree.people.keys()] : []);

  const peopleTotalFor = (ancestorCount) => {
    if (jobOptions.directAncestorsOnly) return ancestorCount;
    return ancestorCount + collectFamilyMemberPids(bundles.values(), ancestorIds()).size;
  };

  const sourcesFetchedCount = () =>
    [...bundles.values()].reduce(
      (sum, entry) => sum + filterAttachedSources(entry.sources).length,
      0,
    );

  const checkpoint = async () => {
    if (hooks.controller) await hooks.controller.checkpoint();
  };

  const onError = (message) => {
    errors.push({ message, at: new Date().toISOString() });
    report({ errors: errors.length, message });
  };

  let cancelled = false;
  let signedInUser = null;
  let pedigree = null;

  try {
    report({ phase: 'session', message: 'Checking FamilySearch session…' });
    await checkpoint();
    signedInUser = await adapter.getCurrentUser();
    if (!signedInUser) {
      throw new Error(
        'You are not signed in to FamilySearch. Open familysearch.org, sign in, then try again.',
      );
    }

    const graph = await discoverParentGraph(adapter, rootPid, generations, {
      checkpoint,
      onProgress: report,
      onError,
    });

    pedigree = await collectPedigree({
      rootPid,
      generations,
      controller: hooks.controller,
      getParents: async (pid) => {
        report({
          phase: 'pedigree',
          message: `Walking pedigree at ${pid}`,
        });
        return graph.getParents(pid);
      },
      onProgress: (info) => {
        report({
          phase: 'pedigree',
          currentGeneration: info.generation,
          peopleTotal: info.peopleDiscovered,
          message: info.collapsed
            ? `Noted pedigree collapse for ${info.pid}`
            : `Discovered ${info.peopleDiscovered} unique ancestors`,
        });
      },
    });

    const ancestorPids = [...pedigree.people.keys()];
    report({
      phase: 'details',
      peopleTotal: ancestorPids.length,
      message: `Fetching details and sources for ${ancestorPids.length} people`,
    });

    for (const pid of ancestorPids) {
      await checkpoint();
      const pedigreePerson = pedigree.people.get(pid);
      report({
        phase: 'details',
        currentGeneration: pedigreePerson?.generations?.[0] ?? 0,
        peopleTotal: peopleTotalFor(ancestorPids.length),
        message: `Fetching ${pid}`,
      });
      const bundle = await fetchPersonBundle(adapter, pid, jobOptions, {
        checkpoint,
        onError,
        onPerson: (item) => {
          bundles.set(pid, item);
          report({
            peopleFetched: bundles.size,
            peopleTotal: peopleTotalFor(ancestorPids.length),
            sourcesFetched: sourcesFetchedCount(),
          });
        },
      });
      bundles.set(pid, bundle);
    }

    if (!jobOptions.directAncestorsOnly) {
      const extraPids = [...collectFamilyMemberPids(bundles.values(), ancestorIds())].filter(
        (pid) => !bundles.has(pid),
      );
      report({
        phase: 'families',
        peopleFetched: bundles.size,
        peopleTotal: ancestorPids.length + extraPids.length,
        sourcesFetched: sourcesFetchedCount(),
        message: extraPids.length
          ? `Fetching ${extraPids.length} spouses and children…`
          : 'No additional spouses or children to fetch.',
      });
      for (const pid of extraPids) {
        await checkpoint();
        report({
          peopleFetched: bundles.size,
          peopleTotal: ancestorPids.length + extraPids.length,
          message: `Fetching family member ${pid}`,
        });
        const bundle = await fetchPersonBundle(
          adapter,
          pid,
          { ...jobOptions, directAncestorsOnly: true },
          {
            checkpoint,
            onError,
            onPerson: (item) => {
              bundles.set(pid, item);
              report({
                peopleFetched: bundles.size,
                peopleTotal: ancestorPids.length + extraPids.length,
                sourcesFetched: sourcesFetchedCount(),
              });
            },
          },
        );
        bundles.set(pid, bundle);
      }
    }
  } catch (error) {
    if (error instanceof CancelledError) {
      cancelled = true;
    } else {
      onError(error.message);
      report({ status: 'error', phase: 'error', message: error.message });
      const model = assembleModel({
        jobOptions,
        signedInUser,
        pedigree,
        bundles,
        errors,
        partial: true,
      });
      return { model, progress: { ...progress, status: 'error' }, cancelled: false, error };
    }
  }

  const model = assembleModel({
    jobOptions,
    signedInUser,
    pedigree,
    bundles,
    errors,
    partial: cancelled,
  });

  report({
    status: cancelled ? 'cancelled' : 'complete',
    phase: cancelled ? 'cancelled' : 'complete',
    message: cancelled
      ? 'Cancelled. Partial results are ready to export.'
      : 'Export complete.',
    peopleFetched: bundles.size,
    peopleTotal: Math.max(progress.peopleTotal, bundles.size),
    sourcesFetched: sourcesFetchedCount(),
  });

  return { model, progress, cancelled };
}

function assembleModel({ jobOptions, signedInUser, pedigree, bundles, errors, partial }) {
  const persons = [];
  const ancestorIds = new Set(pedigree ? [...pedigree.people.keys()] : []);

  for (const [pid, bundle] of bundles) {
    const pedigreePerson = pedigree?.people.get(pid) || null;
    const role = pid === jobOptions.rootPid ? 'root' : ancestorIds.has(pid) ? 'ancestor' : 'family';
    persons.push(toExportPerson(bundle, pedigreePerson, role));
  }

  const root = persons.find((person) => person.pid === jobOptions.rootPid);
  const sourcesIndex = buildSourcesIndex(persons);
  const researchGaps = buildResearchGaps(
    persons.filter((person) => person.role !== 'family'),
    { generationsRequested: jobOptions.generations },
  );

  return {
    metadata: {
      exportedAt: new Date().toISOString(),
      rootPid: jobOptions.rootPid,
      rootName: root?.fullName || jobOptions.rootPid,
      generationsRequested: jobOptions.generations,
      options: {
        directAncestorsOnly: jobOptions.directAncestorsOnly,
        includeMemories: jobOptions.includeMemories,
      },
      partial,
      signedInUser: signedInUser
        ? { displayName: signedInUser.displayName, personId: signedInUser.personId }
        : null,
    },
    persons,
    sourcesIndex,
    researchGaps,
    errors,
  };
}

export { clampGenerations };
