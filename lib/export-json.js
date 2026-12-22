import { SCHEMA_VERSION } from './constants.js';
import { filterAttachedSources } from './parsers.js';
import { buildResearchGaps } from './research-gaps.js';

/**
 * Build the Ancestry Researcher JSON document.
 * @param {object} model
 */
export function buildJsonExport(model) {
  const persons = sortPersons(model.persons || []).map((person) => ({
    ...person,
    sources: filterAttachedSources(person.sources),
  }));
  const sourcesIndex = buildSourcesIndex(persons);
  const researchGaps = buildResearchGaps(persons, {
    generationsRequested: model.metadata?.generationsRequested ?? 0,
  });

  const document = {
    metadata: {
      schemaVersion: SCHEMA_VERSION,
      exportedAt: model.metadata?.exportedAt || new Date().toISOString(),
      rootPid: model.metadata?.rootPid || null,
      rootName: model.metadata?.rootName || null,
      generationsRequested: model.metadata?.generationsRequested ?? null,
      options: {
        directAncestorsOnly: model.metadata?.options?.directAncestorsOnly ?? true,
        includeMemories: model.metadata?.options?.includeMemories ?? true,
      },
      counts: {
        persons: persons.length,
        sources: Object.keys(sourcesIndex).length,
        memories: persons.reduce((sum, person) => sum + (person.memories?.length || 0), 0),
        researchGaps: researchGaps.length,
        errors: model.errors?.length || 0,
      },
      partial: Boolean(model.metadata?.partial),
      signedInUser: model.metadata?.signedInUser || null,
    },
    persons,
    sourcesIndex,
    researchGaps,
  };

  if (model.families?.length) document.families = model.families;
  if (model.errors?.length) document.errors = model.errors;
  return document;
}

export function serializeJsonExport(model) {
  return `${JSON.stringify(buildJsonExport(model), null, 2)}\n`;
}

function sortPersons(persons) {
  return [...persons].sort((a, b) => {
    const genA = Math.min(...(a.generations?.length ? a.generations : [99]));
    const genB = Math.min(...(b.generations?.length ? b.generations : [99]));
    if (genA !== genB) return genA - genB;
    const ahnA = Math.min(...(a.ahnentafelNumbers?.length ? a.ahnentafelNumbers : [9999]));
    const ahnB = Math.min(...(b.ahnentafelNumbers?.length ? b.ahnentafelNumbers : [9999]));
    return ahnA - ahnB;
  });
}

/**
 * @param {object[]} persons
 */
export function buildSourcesIndex(persons) {
  /** @type {Record<string, object>} */
  const index = {};
  for (const person of persons) {
    for (const source of filterAttachedSources(person.sources)) {
      if (!source?.sourceId) continue;
      if (!index[source.sourceId]) {
        index[source.sourceId] = {
          sourceId: source.sourceId,
          title: source.title || null,
          citation: source.citation || null,
          url: source.url || null,
          notes: source.notes || [],
          modifiedDate: source.modifiedDate || null,
          attachedPersonIds: [],
        };
      }
      if (!index[source.sourceId].attachedPersonIds.includes(person.pid)) {
        index[source.sourceId].attachedPersonIds.push(person.pid);
      }
    }
  }
  return index;
}
