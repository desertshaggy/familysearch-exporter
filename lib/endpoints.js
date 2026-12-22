/**
 * Isolated FamilySearch web-tree endpoint builders.
 * Host is www.familysearch.org so the signed-in browser session can be reused
 * without a developer API key. Update this file if FamilySearch changes paths.
 */

import { ANCESTRY_MAX_GENERATIONS, FS_ORIGIN } from './constants.js';

/**
 * @param {string} path
 * @param {Record<string, string | number | boolean | undefined | null>} [query]
 * @returns {string}
 */
export function buildUrl(path, query = {}) {
  const url = new URL(path, FS_ORIGIN);
  for (const [key, value] of Object.entries(query)) {
    if (value === undefined || value === null || value === '') continue;
    url.searchParams.set(key, String(value));
  }
  return url.toString();
}

export const endpoints = {
  currentUser() {
    return buildUrl('/platform/users/current');
  },

  /**
   * @param {string} pid
   * @param {{ relatives?: boolean, sourceDescriptions?: boolean }} [opts]
   */
  person(pid, opts = {}) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}`, {
      relatives: opts.relatives ? 'true' : undefined,
      sourceDescriptions: opts.sourceDescriptions ? 'true' : undefined,
    });
  },

  /** @param {string} pid */
  personSources(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/sources`);
  },

  /** @param {string} pid */
  personNotes(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/notes`);
  },

  /**
   * @param {string} pid
   * @param {{ start?: number, count?: number }} [opts]
   */
  personMemories(pid, opts = {}) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/memories`, {
      start: opts.start ?? 0,
      count: opts.count ?? 50,
    });
  },

  /** @param {string} pid */
  personParents(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/parents`);
  },

  /** @param {string} pid */
  personFamilies(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/families`);
  },

  /** @param {string} pid */
  personSpouses(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/spouses`);
  },

  /** @param {string} pid */
  personChildren(pid) {
    return buildUrl(`/platform/tree/persons/${encodeURIComponent(pid)}/children`);
  },

  /**
   * @param {string} pid
   * @param {number} generations ancestor generations (FamilySearch max 8)
   */
  ancestry(pid, generations) {
    const gens = Math.max(1, Math.min(ANCESTRY_MAX_GENERATIONS, Number(generations) || 1));
    return buildUrl('/platform/tree/ancestry', {
      person: pid,
      generations: gens,
      personDetails: 'true',
    });
  },
};
