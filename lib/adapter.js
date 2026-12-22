/**
 * High-level FamilySearch session adapter.
 * Endpoints and parsers stay in their own modules; this file orchestrates calls.
 */

import { endpoints } from './endpoints.js';
import {
  mergedPidFromHeaders,
  parseAncestryPayload,
  parseCurrentUser,
  parseFamiliesPayload,
  parseMemoriesPayload,
  parseNotesPayload,
  parseParentsPayload,
  parsePersonPayload,
  parseSourcesPayload,
} from './parsers.js';
import { HttpError } from './http.js';
import { normalizePid } from './pid.js';

/**
 * @param {ReturnType<import('./http.js').createHttpClient>} http
 */
export function createFamilySearchAdapter(http) {
  async function getJson(url) {
    const result = await http.request(url);
    if (result.status === 301 || result.status === 302) {
      const merged = mergedPidFromHeaders(result.response.headers);
      const error = new HttpError('Person was merged', { status: result.status, url });
      error.mergedPid = merged;
      throw error;
    }
    if (result.status === 404 || result.status === 410) {
      const error = new HttpError(`FamilySearch resource not found (${result.status})`, {
        status: result.status,
        url,
      });
      throw error;
    }
    return result;
  }

  async function getCurrentUser() {
    const result = await getJson(endpoints.currentUser());
    return parseCurrentUser(result.json);
  }

  async function getPerson(pid) {
    const id = normalizePid(pid);
    try {
      const result = await getJson(endpoints.person(id, { sourceDescriptions: true }));
      return {
        person: parsePersonPayload(result.json),
        sources: parseSourcesPayload(result.json, id),
        raw: result.json,
      };
    } catch (error) {
      if (error.mergedPid) return getPerson(error.mergedPid);
      throw error;
    }
  }

  async function getSources(pid) {
    const id = normalizePid(pid);
    const result = await getJson(endpoints.personSources(id));
    if (result.empty) return [];
    return parseSourcesPayload(result.json, id);
  }

  async function getNotes(pid) {
    const id = normalizePid(pid);
    try {
      const result = await getJson(endpoints.personNotes(id));
      if (result.empty) return [];
      return parseNotesPayload(result.json);
    } catch (error) {
      if (error.status === 404) return [];
      throw error;
    }
  }

  async function getMemories(pid) {
    const id = normalizePid(pid);
    const memories = [];
    let start = 0;
    const count = 50;
    for (;;) {
      const result = await getJson(endpoints.personMemories(id, { start, count }));
      if (result.empty || result.status === 204) break;
      const page = parseMemoriesPayload(result.json);
      memories.push(...page);
      if (page.length < count) break;
      start += count;
      if (start > 500) break;
    }
    return memories;
  }

  async function getParents(pid) {
    const id = normalizePid(pid);
    const result = await getJson(endpoints.personParents(id));
    if (result.empty || result.status === 204) {
      return { fatherPid: null, motherPid: null, parentPids: [], people: [] };
    }
    return parseParentsPayload(result.json, id);
  }

  async function getFamilies(pid) {
    const id = normalizePid(pid);
    const result = await getJson(endpoints.personFamilies(id));
    if (result.empty) {
      return {
        spousePids: [],
        childPids: [],
        fatherPid: null,
        motherPid: null,
        marriages: [],
        people: [],
      };
    }
    return parseFamiliesPayload(result.json, id);
  }

  async function getAncestry(pid, generations) {
    const id = normalizePid(pid);
    try {
      const result = await getJson(endpoints.ancestry(id, generations));
      return parseAncestryPayload(result.json);
    } catch (error) {
      if (error.mergedPid) return getAncestry(error.mergedPid, generations);
      throw error;
    }
  }

  return {
    getCurrentUser,
    getPerson,
    getSources,
    getNotes,
    getMemories,
    getParents,
    getFamilies,
    getAncestry,
  };
}
