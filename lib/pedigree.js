/**
 * Pedigree traversal, Ahnentafel numbering, and pedigree-collapse tracking.
 */

/**
 * @param {number} ahnentafel
 * @returns {number} generation depth; root is 0
 */
export function generationFromAhnentafel(ahnentafel) {
  const n = Number(ahnentafel);
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.floor(Math.log2(n));
}

/**
 * Father of n is 2n; mother of n is 2n+1.
 * @param {number} ahnentafel
 * @param {'father' | 'mother'} role
 */
export function childAhnentafel(ahnentafel, role) {
  return role === 'father' ? ahnentafel * 2 : ahnentafel * 2 + 1;
}

/**
 * Remap a local Ahnentafel number onto a global pedigree.
 * If the hop root already has global number A, local L maps to:
 *   A * 2^g + (L - 2^g) where g = floor(log2(L))
 * @param {number} rootAhnentafel
 * @param {number} localAhnentafel
 */
export function remapAhnentafel(rootAhnentafel, localAhnentafel) {
  const local = Number(localAhnentafel);
  const root = Number(rootAhnentafel);
  if (local <= 1) return root;
  const generation = generationFromAhnentafel(local);
  const offset = local - 2 ** generation;
  return root * 2 ** generation + offset;
}

/**
 * Maximum Ahnentafel number for N ancestor generations (root included).
 * generations=1 → parents → max 3; generations=6 → max 127.
 * @param {number} generations
 */
export function maxAhnentafelForGenerations(generations) {
  const gens = Math.max(0, Number(generations) || 0);
  return 2 ** (gens + 1) - 1;
}

/**
 * @typedef {object} PedigreeOccurrence
 * @property {string} pid
 * @property {number} generation
 * @property {number} ahnentafel
 */

/**
 * @typedef {object} PedigreePerson
 * @property {string} pid
 * @property {number[]} generations
 * @property {number[]} ahnentafelNumbers
 * @property {string | null} fatherPid
 * @property {string | null} motherPid
 */

/**
 * Walk ancestors breadth-first, recording every generation and Ahnentafel
 * number. A person who appears on more than one line is fetched once.
 *
 * @param {object} options
 * @param {string} options.rootPid
 * @param {number} options.generations ancestor generations to include
 * @param {(pid: string) => Promise<{ fatherPid: string | null, motherPid: string | null }>} options.getParents
 * @param {(info: object) => void} [options.onProgress]
 * @param {{ checkpoint: () => Promise<void>, cancelled: boolean }} [options.controller]
 */
export async function collectPedigree(options) {
  const { rootPid, generations, getParents, onProgress, controller } = options;
  const maxGeneration = Math.max(0, Number(generations) || 0);

  /** @type {Map<string, PedigreePerson>} */
  const people = new Map();
  /** @type {PedigreeOccurrence[]} */
  const occurrences = [];
  /** @type {Set<string>} */
  const fetched = new Set();
  /** @type {Array<{ pid: string, generation: number, ahnentafel: number }>} */
  const queue = [{ pid: rootPid, generation: 0, ahnentafel: 1 }];

  function ensurePerson(pid) {
    if (!people.has(pid)) {
      people.set(pid, {
        pid,
        generations: [],
        ahnentafelNumbers: [],
        fatherPid: null,
        motherPid: null,
      });
    }
    return people.get(pid);
  }

  function recordOccurrence(pid, generation, ahnentafel) {
    const person = ensurePerson(pid);
    if (!person.generations.includes(generation)) person.generations.push(generation);
    if (!person.ahnentafelNumbers.includes(ahnentafel)) {
      person.ahnentafelNumbers.push(ahnentafel);
    }
    occurrences.push({ pid, generation, ahnentafel });
  }

  while (queue.length) {
    if (controller) await controller.checkpoint();
    const current = queue.shift();
    recordOccurrence(current.pid, current.generation, current.ahnentafel);

    if (fetched.has(current.pid)) {
      const known = people.get(current.pid);
      if (current.generation < maxGeneration) {
        enqueueParents(known, current);
      }
      onProgress?.({
        generation: current.generation,
        peopleDiscovered: people.size,
        collapsed: true,
        pid: current.pid,
      });
      continue;
    }

    fetched.add(current.pid);
    let parents = { fatherPid: null, motherPid: null };
    if (current.generation < maxGeneration) {
      parents = (await getParents(current.pid)) || parents;
    }
    const record = ensurePerson(current.pid);
    record.fatherPid = parents.fatherPid || null;
    record.motherPid = parents.motherPid || null;

    if (current.generation < maxGeneration) {
      enqueueParents(record, current);
    }

    onProgress?.({
      generation: current.generation,
      peopleDiscovered: people.size,
      collapsed: false,
      pid: current.pid,
    });
  }

  for (const person of people.values()) {
    person.generations.sort((a, b) => a - b);
    person.ahnentafelNumbers.sort((a, b) => a - b);
  }

  return {
    people,
    occurrences,
    uniqueCount: people.size,
    collapsedCount: occurrences.length - people.size,
  };

  function enqueueParents(record, current) {
    if (record.fatherPid) {
      queue.push({
        pid: record.fatherPid,
        generation: current.generation + 1,
        ahnentafel: childAhnentafel(current.ahnentafel, 'father'),
      });
    }
    if (record.motherPid) {
      queue.push({
        pid: record.motherPid,
        generation: current.generation + 1,
        ahnentafel: childAhnentafel(current.ahnentafel, 'mother'),
      });
    }
  }
}

/**
 * Build the same pedigree map from ancestry payloads that already include
 * Ahnentafel numbers. Useful when FamilySearch returns a batch of ancestors.
 *
 * @param {Array<{ pid: string, ahnentafel: number, fatherPid?: string | null, motherPid?: string | null }>} entries
 * @param {number} maxGeneration
 */
export function pedigreeFromAncestryEntries(entries, maxGeneration) {
  /** @type {Map<string, PedigreePerson>} */
  const people = new Map();
  const occurrences = [];

  for (const entry of entries) {
    const generation = generationFromAhnentafel(entry.ahnentafel);
    if (generation > maxGeneration) continue;
    if (!people.has(entry.pid)) {
      people.set(entry.pid, {
        pid: entry.pid,
        generations: [],
        ahnentafelNumbers: [],
        fatherPid: entry.fatherPid || null,
        motherPid: entry.motherPid || null,
      });
    }
    const person = people.get(entry.pid);
    if (entry.fatherPid) person.fatherPid = entry.fatherPid;
    if (entry.motherPid) person.motherPid = entry.motherPid;
    if (!person.generations.includes(generation)) person.generations.push(generation);
    if (!person.ahnentafelNumbers.includes(entry.ahnentafel)) {
      person.ahnentafelNumbers.push(entry.ahnentafel);
    }
    occurrences.push({ pid: entry.pid, generation, ahnentafel: entry.ahnentafel });
  }

  for (const person of people.values()) {
    person.generations.sort((a, b) => a - b);
    person.ahnentafelNumbers.sort((a, b) => a - b);
  }

  return {
    people,
    occurrences,
    uniqueCount: people.size,
    collapsedCount: Math.max(0, occurrences.length - people.size),
  };
}
