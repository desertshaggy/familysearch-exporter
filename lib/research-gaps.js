/**
 * Flag ancestors that Ancestry Researcher should investigate next.
 */

import { filterAttachedSources } from './parsers.js';

function missingDate(vital) {
  return !vital?.date?.original && !vital?.date?.normalized;
}

function missingPlace(vital) {
  return !vital?.place?.original && !vital?.place?.normalized;
}

/**
 * @param {object[]} persons exported person records
 * @param {{ generationsRequested: number }} options
 */
export function buildResearchGaps(persons, options) {
  const maxGeneration = Number(options.generationsRequested) || 0;
  /** @type {object[]} */
  const gaps = [];

  for (const person of persons) {
    const generations = person.generations || [];
    const minGeneration = generations.length ? Math.min(...generations) : 0;
    const reasons = [];

    const needsParents = minGeneration < maxGeneration;
    if (needsParents && !person.parentPids?.father && !person.fatherPid) {
      reasons.push('missing_father');
    }
    if (needsParents && !person.parentPids?.mother && !person.motherPid) {
      reasons.push('missing_mother');
    }
    if (needsParents && !(person.parentPids?.father || person.fatherPid) && !(person.parentPids?.mother || person.motherPid)) {
      reasons.push('missing_parents');
    }

    if (missingDate(person.vitals?.birth)) reasons.push('missing_birth_date');
    if (missingPlace(person.vitals?.birth)) reasons.push('missing_birth_place');

    if (!person.living) {
      if (missingDate(person.vitals?.death)) reasons.push('missing_death_date');
      if (missingPlace(person.vitals?.death)) reasons.push('missing_death_place');
    }

    if (filterAttachedSources(person.sources).length === 0) {
      reasons.push('no_attached_sources');
    }

    if (!reasons.length) continue;

    gaps.push({
      pid: person.pid,
      fullName: person.fullName,
      generations,
      ahnentafelNumbers: person.ahnentafelNumbers || [],
      generation: minGeneration,
      reasons,
      familySearchUrl: person.familySearchUrl,
      living: Boolean(person.living),
    });
  }

  gaps.sort((a, b) => {
    if (a.generation !== b.generation) return a.generation - b.generation;
    const ahnA = a.ahnentafelNumbers[0] || 0;
    const ahnB = b.ahnentafelNumbers[0] || 0;
    return ahnA - ahnB;
  });

  return gaps;
}

export const GAP_LABELS = {
  missing_father: 'Father not linked',
  missing_mother: 'Mother not linked',
  missing_parents: 'No parents linked (brick wall)',
  missing_birth_date: 'Missing birth date',
  missing_birth_place: 'Missing birth place',
  missing_death_date: 'Missing death date',
  missing_death_place: 'Missing death place',
  no_attached_sources: 'No attached sources',
};
