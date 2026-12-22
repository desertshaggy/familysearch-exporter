/**
 * GEDCOM X / FamilySearch JSON parsers.
 * Keep response-shape knowledge here so endpoint tweaks stay localized.
 */

import { PERSON_URL, SOURCE_PAGE_URL } from './constants.js';
import { normalizePid } from './pid.js';

const VITAL_TYPES = {
  birth: ['http://gedcomx.org/Birth'],
  christening: [
    'http://gedcomx.org/Christening',
    'http://gedcomx.org/Baptism',
    'http://gedcomx.org/ChristianBaptism',
  ],
  death: ['http://gedcomx.org/Death'],
  burial: ['http://gedcomx.org/Burial', 'http://gedcomx.org/Cremation'],
};

/**
 * @param {unknown} ref
 * @returns {string | null}
 */
export function resourceId(ref) {
  if (!ref) return null;
  if (typeof ref === 'string') return normalizePid(ref) || stripHash(ref);
  const resourceIdValue = ref.resourceId || ref.resourceID;
  if (resourceIdValue) {
    return normalizePid(resourceIdValue) || String(resourceIdValue).replace(/^#/, '');
  }
  const resource = String(ref.resource || ref.href || '');
  if (!resource) return null;
  if (resource.startsWith('#')) return resource.slice(1);
  const person = resource.match(/\/persons\/([^/?#]+)/i);
  if (person) return normalizePid(person[1]) || person[1];
  const description = resource.match(/\/(?:sources\/)?descriptions\/([^/?#]+)/i);
  if (description) return description[1];
  return normalizePid(resource);
}

function stripHash(value) {
  return String(value).replace(/^#/, '');
}

function localName(type) {
  if (!type) return '';
  const text = String(type);
  const slash = text.lastIndexOf('/');
  return slash >= 0 ? text.slice(slash + 1) : text;
}

function firstText(list, key = 'value') {
  if (!Array.isArray(list) || !list.length) return null;
  const item = list[0];
  if (item == null) return null;
  if (typeof item === 'string') return item;
  return item[key] || item.text || null;
}

function parseDate(date) {
  if (!date) return { original: null, normalized: null, formal: null };
  const normalizedList = Array.isArray(date.normalized) ? date.normalized : [];
  return {
    original: date.original || null,
    normalized: date.formal || firstText(normalizedList) || date.normalized || null,
    formal: date.formal || null,
  };
}

function parsePlace(place) {
  if (!place) return { original: null, normalized: null };
  const normalizedList = Array.isArray(place.normalized) ? place.normalized : [];
  return {
    original: place.original || null,
    normalized: firstText(normalizedList) || place.description || null,
  };
}

/**
 * @param {object} fact
 */
export function parseFact(fact) {
  if (!fact) return null;
  return {
    id: fact.id || null,
    type: localName(fact.type) || fact.type || 'Fact',
    typeUri: fact.type || null,
    date: parseDate(fact.date),
    place: parsePlace(fact.place),
    value: fact.value || null,
  };
}

function pickVital(facts, uris) {
  const match = (facts || []).find((fact) => uris.includes(fact.type));
  if (!match) {
    return {
      date: { original: null, normalized: null, formal: null },
      place: { original: null, normalized: null },
    };
  }
  return {
    date: parseDate(match.date),
    place: parsePlace(match.place),
    value: match.value || null,
  };
}

function parseName(person) {
  const names = Array.isArray(person?.names) ? person.names : [];
  const preferred =
    names.find((name) => name.preferred) ||
    names.find((name) => name.type === 'http://gedcomx.org/BirthName') ||
    names[0] ||
    null;
  const form = preferred?.nameForms?.[0] || {};
  const parts = Array.isArray(form.parts) ? form.parts : [];
  const given =
    parts
      .filter((part) => String(part.type || '').endsWith('Given'))
      .map((part) => part.value)
      .filter(Boolean)
      .join(' ') || null;
  const surname =
    parts
      .filter((part) => String(part.type || '').endsWith('Surname'))
      .map((part) => part.value)
      .filter(Boolean)
      .join(' ') || null;
  const full =
    form.fullText ||
    person?.display?.name ||
    [given, surname].filter(Boolean).join(' ') ||
    null;
  return { full, given, surname };
}

function parseSex(person) {
  const type = person?.gender?.type || '';
  if (type.endsWith('Male')) return 'Male';
  if (type.endsWith('Female')) return 'Female';
  const display = person?.display?.gender;
  if (display) return display;
  return 'Unknown';
}

function lifespanFrom(person, vitals) {
  if (person?.display?.lifespan) return person.display.lifespan;
  const birth =
    vitals.birth.date.normalized ||
    vitals.birth.date.original ||
    person?.display?.birthDate ||
    '';
  const death =
    vitals.death.date.normalized ||
    vitals.death.date.original ||
    person?.display?.deathDate ||
    '';
  if (!birth && !death) return person?.living ? 'Living' : null;
  if (person?.living) return `${birth || '?'} – Living`;
  return `${birth || '?'} – ${death || '?'}`;
}

/**
 * @param {object} rawPerson
 * @returns {object}
 */
export function parsePerson(rawPerson) {
  if (!rawPerson) return null;
  const pid = normalizePid(rawPerson.id) || rawPerson.id;
  const facts = Array.isArray(rawPerson.facts) ? rawPerson.facts : [];
  const vitals = {
    birth: pickVital(facts, VITAL_TYPES.birth),
    christening: pickVital(facts, VITAL_TYPES.christening),
    death: pickVital(facts, VITAL_TYPES.death),
    burial: pickVital(facts, VITAL_TYPES.burial),
  };
  const vitalUris = new Set(Object.values(VITAL_TYPES).flat());
  const otherFacts = facts
    .filter((fact) => !vitalUris.has(fact.type))
    .map(parseFact)
    .filter(Boolean);
  const name = parseName(rawPerson);
  const notes = parseNotes(rawPerson.notes);

  return {
    pid,
    fullName: name.full,
    givenName: name.given,
    surname: name.surname,
    sex: parseSex(rawPerson),
    living: Boolean(rawPerson.living),
    lifespan: lifespanFrom(rawPerson, vitals),
    vitals,
    otherFacts,
    notes,
    display: rawPerson.display || {},
    ascendancyNumber: rawPerson.display?.ascendancyNumber
      ? Number(rawPerson.display.ascendancyNumber)
      : null,
    familySearchUrl: pid ? PERSON_URL(pid) : null,
    sourceRefs: Array.isArray(rawPerson.sources) ? rawPerson.sources : [],
  };
}

/**
 * @param {object} payload
 * @returns {object | null}
 */
export function parsePersonPayload(payload) {
  const person = payload?.persons?.[0];
  return person ? parsePerson(person) : null;
}

/**
 * @param {object[] | undefined} notes
 */
export function parseNotes(notes) {
  if (!Array.isArray(notes)) return [];
  return notes
    .map((note) => ({
      subject: note.subject || null,
      text: note.text || note.value || '',
    }))
    .filter((note) => note.subject || note.text);
}

/**
 * @param {object} payload
 */
export function parseNotesPayload(payload) {
  const personNotes = payload?.persons?.[0]?.notes;
  if (personNotes) return parseNotes(personNotes);
  if (Array.isArray(payload?.notes)) return parseNotes(payload.notes);
  return [];
}

function citationText(description) {
  return firstText(description?.citations) || null;
}

function sourceTitle(description) {
  return firstText(description?.titles) || description?.titleLabel?.value || null;
}

function sourceNotes(description) {
  if (!Array.isArray(description?.notes)) return [];
  return description.notes.map((note) => note.text || note.value || '').filter(Boolean);
}

function modifiedIso(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return new Date(value).toISOString();
  const numeric = Number(value);
  if (Number.isFinite(numeric) && String(value).trim() !== '' && numeric > 1e11) {
    return new Date(numeric).toISOString();
  }
  return String(value);
}

function publicSourceUrl(description) {
  const about = description?.about || description?.links?.description?.href || null;
  if (!about) {
    return description?.id ? SOURCE_PAGE_URL(description.id) : null;
  }
  return String(about)
    .replace('https://api.familysearch.org', 'https://www.familysearch.org')
    .replace('http://familysearch.org', 'https://www.familysearch.org')
    .replace('https://familysearch.org', 'https://www.familysearch.org');
}

function tagLabels(tags) {
  if (!Array.isArray(tags)) return [];
  return tags
    .map((tag) => localName(tag.resource || tag) || tag.resource || null)
    .filter(Boolean);
}

/**
 * Merge person source references with source descriptions.
 * @param {object} payload sources endpoint or person payload
 * @param {string} [pid]
 */
export function parseSourcesPayload(payload, pid) {
  const descriptions = new Map();
  for (const description of payload?.sourceDescriptions || []) {
    if (!description?.id) continue;
    if (description.resourceType === 'http://gedcomx.org/Person') continue;
    descriptions.set(description.id, description);
  }

  const person =
    (payload?.persons || []).find((item) => !pid || item.id === pid) ||
    payload?.persons?.[0] ||
    null;
  const refs = Array.isArray(person?.sources) ? person.sources : [];

  /** @type {object[]} */
  const sources = [];
  const seen = new Set();

  for (const ref of refs) {
    const sourceId = stripHash(ref.descriptionId || ref.description || '');
    if (!sourceId || seen.has(sourceId)) continue;
    seen.add(sourceId);
    const description = descriptions.get(sourceId) || {};
    sources.push(buildSourceRecord(sourceId, description, ref));
  }

  for (const [sourceId, description] of descriptions) {
    if (seen.has(sourceId)) continue;
    if (String(sourceId).startsWith('SD-')) continue;
    seen.add(sourceId);
    sources.push(buildSourceRecord(sourceId, description, null));
  }

  return sources.filter((source) => !isFamilyTreePlaceholderSource(source));
}

/**
 * FamilySearch includes a source description for the shared Family Tree itself
 * (for example sourceId `sd_tree_MMMM-MMM` pointing at `/platform/trees/MMMM-MMM`).
 * Those are not genealogical sources. A record is kept when it has a title,
 * citation, notes, reason, linked facts, or a real record URL.
 * @param {object | null | undefined} source
 * @returns {boolean}
 */
export function isFamilyTreePlaceholderSource(source) {
  if (!source || typeof source !== 'object') return false;
  if (hasRealSourceContent(source)) return false;
  return looksLikeFamilyTreeSelfReference(source);
}

/**
 * @param {object[] | undefined} sources
 * @returns {object[]}
 */
export function filterAttachedSources(sources) {
  if (!Array.isArray(sources)) return [];
  return sources.filter((source) => source && !isFamilyTreePlaceholderSource(source));
}

function hasRealSourceContent(source) {
  if (textValue(source.title)) return true;
  if (textValue(source.citation)) return true;
  if (textValue(source.reasonToBelieve)) return true;
  const notes = Array.isArray(source.notes) ? source.notes : [];
  if (notes.some((note) => textValue(typeof note === 'string' ? note : note?.text || note?.value))) {
    return true;
  }
  const tags = [...(source.tags || []), ...(source.linkedFacts || [])];
  if (tags.some((tag) => textValue(tag))) return true;
  return isGenealogicalRecordUrl(source.url) || isGenealogicalRecordUrl(source.about);
}

function looksLikeFamilyTreeSelfReference(source) {
  const sourceId = String(source.sourceId || source.id || '');
  const about = `${source.about || ''} ${source.url || ''}`;
  return (
    /^sd[_-]tree[_-]/i.test(sourceId) ||
    /\/platform\/trees\//i.test(about) ||
    /\/platform\/collections\/tree\b/i.test(about)
  );
}

function isGenealogicalRecordUrl(value) {
  const url = String(value || '');
  if (!url) return false;
  if (/\/platform\/trees\//i.test(url) || /\/platform\/collections\/tree\b/i.test(url)) return false;
  return (
    /\/ark:\//i.test(url) ||
    /\/pal:\//i.test(url) ||
    /familysearch\.org\/(?:search|records|photos|tree\/sources)\b/i.test(url) ||
    /\/sources\/descriptions\//i.test(url)
  );
}

function textValue(value) {
  return Boolean(value && String(value).trim());
}

function buildSourceRecord(sourceId, description, ref) {
  return {
    sourceId,
    title: sourceTitle(description),
    citation: citationText(description),
    url: publicSourceUrl(description) || SOURCE_PAGE_URL(sourceId),
    tags: tagLabels(ref?.tags),
    linkedFacts: tagLabels(ref?.tags),
    reasonToBelieve: ref?.attribution?.changeMessage || null,
    notes: sourceNotes(description),
    modifiedDate: modifiedIso(
      ref?.attribution?.modified || description?.attribution?.modified || description?.modified,
    ),
    about: description?.about || null,
  };
}

/**
 * @param {object} payload
 */
export function parseMemoriesPayload(payload) {
  const descriptions = Array.isArray(payload?.sourceDescriptions)
    ? payload.sourceDescriptions
    : [];
  return descriptions
    .filter((item) => item && (item.id || item.about || item.titles))
    .map((item) => {
      const qualifier =
        item.artifactMetadata?.[0]?.qualifiers?.[0]?.name ||
        item.resourceType ||
        item.mediaType ||
        null;
      return {
        memoryId: item.id || null,
        title: firstText(item.titles) || null,
        description: firstText(item.descriptions) || null,
        mediaType: item.mediaType || null,
        type: localName(qualifier) || qualifier,
        url: publicSourceUrl(item),
        imageUrl: item.links?.image?.href || item.about || null,
        thumbnailUrl: item.links?.['image-thumbnail']?.href || null,
        filename: item.artifactMetadata?.[0]?.filename || null,
      };
    });
}

function parentFactTypes(facts) {
  return (facts || []).map((fact) => localName(fact.type));
}

function isBiological(facts) {
  const types = parentFactTypes(facts);
  if (!types.length) return true;
  return types.some((type) => /BiologicalParent/i.test(type));
}

/**
 * @param {object} payload
 * @param {string} childPid
 * @param {Map<string, object> | Record<string, object>} [peopleById]
 */
export function parseParentsPayload(payload, childPid, peopleById = {}) {
  const lookup = peopleById instanceof Map ? peopleById : new Map(Object.entries(peopleById));
  for (const person of payload?.persons || []) {
    lookup.set(person.id, parsePerson(person));
  }

  const relationships = payload?.childAndParentsRelationships || [];
  const relevant = relationships.filter((rel) => {
    const child = resourceId(rel.child);
    return !childPid || child === childPid;
  });

  const preferred =
    relevant.find(
      (rel) => isBiological(rel.parent1Facts) && isBiological(rel.parent2Facts),
    ) || relevant[0];

  if (!preferred) {
    return { fatherPid: null, motherPid: null, parentPids: [], people: [...lookup.values()] };
  }

  const parentIds = [resourceId(preferred.parent1), resourceId(preferred.parent2)].filter(
    Boolean,
  );
  return assignParents(parentIds, lookup, childPid);
}

function assignParents(parentIds, lookup, childPid) {
  let fatherPid = null;
  let motherPid = null;
  const unknown = [];

  for (const pid of parentIds) {
    const person = lookup.get(pid);
    const sex = person?.sex;
    if (sex === 'Male' && !fatherPid) fatherPid = pid;
    else if (sex === 'Female' && !motherPid) motherPid = pid;
    else unknown.push(pid);
  }

  for (const pid of unknown) {
    if (!fatherPid) fatherPid = pid;
    else if (!motherPid) motherPid = pid;
  }

  return {
    childPid,
    fatherPid,
    motherPid,
    parentPids: [fatherPid, motherPid].filter(Boolean),
    people: [...lookup.values()],
  };
}

/**
 * Infer parents from Ahnentafel adjacency in an ancestry payload.
 * @param {object[]} persons parsed or raw persons with ascendancy numbers
 */
export function parentsFromAscendancy(persons) {
  const byAhn = new Map();
  for (const person of persons) {
    const ahn = Number(person.ascendancyNumber || person.display?.ascendancyNumber);
    const pid = person.pid || person.id;
    if (ahn && pid) byAhn.set(ahn, pid);
  }
  /** @type {Map<string, { fatherPid: string | null, motherPid: string | null }>} */
  const parents = new Map();
  for (const [ahn, pid] of byAhn) {
    parents.set(pid, {
      fatherPid: byAhn.get(ahn * 2) || parents.get(pid)?.fatherPid || null,
      motherPid: byAhn.get(ahn * 2 + 1) || parents.get(pid)?.motherPid || null,
    });
  }
  return parents;
}

/**
 * @param {object} payload
 */
export function parseAncestryPayload(payload) {
  const persons = (payload?.persons || []).map(parsePerson).filter(Boolean);
  const relationships = payload?.childAndParentsRelationships || [];
  return {
    persons,
    relationships,
    parentsByPid: parentsFromAscendancy(persons),
  };
}

/**
 * @param {object} payload
 * @param {string} pid
 */
export function parseFamiliesPayload(payload, pid) {
  const people = (payload?.persons || []).map(parsePerson).filter(Boolean);
  const peopleById = new Map(people.map((person) => [person.pid, person]));
  const spousePids = new Set();
  const childPids = new Set();
  const parent = parseParentsPayload(payload, pid, peopleById);

  for (const rel of payload?.relationships || []) {
    const type = String(rel.type || '');
    const p1 = resourceId(rel.person1);
    const p2 = resourceId(rel.person2);
    if (type.endsWith('Couple')) {
      if (p1 === pid && p2) spousePids.add(p2);
      if (p2 === pid && p1) spousePids.add(p1);
    }
    if (type.endsWith('ParentChild')) {
      if (p1 === pid && p2) childPids.add(p2);
      if (p2 === pid && p1) {
        // p1 is parent, p2 is child — already handled.
      }
    }
  }

  for (const rel of payload?.childAndParentsRelationships || []) {
    const child = resourceId(rel.child);
    const p1 = resourceId(rel.parent1);
    const p2 = resourceId(rel.parent2);
    if (p1 === pid || p2 === pid) {
      if (child) childPids.add(child);
      if (p1 && p1 !== pid) spousePids.add(p1);
      if (p2 && p2 !== pid) spousePids.add(p2);
    }
  }

  const marriages = [];
  for (const rel of payload?.relationships || []) {
    if (!String(rel.type || '').endsWith('Couple')) continue;
    const p1 = resourceId(rel.person1);
    const p2 = resourceId(rel.person2);
    if (p1 !== pid && p2 !== pid) continue;
    const marriageFact = (rel.facts || []).find((fact) =>
      String(fact.type || '').endsWith('Marriage'),
    );
    marriages.push({
      spousePid: p1 === pid ? p2 : p1,
      marriage: marriageFact ? parseFact(marriageFact) : null,
    });
  }

  return {
    spousePids: [...spousePids],
    childPids: [...childPids],
    fatherPid: parent.fatherPid,
    motherPid: parent.motherPid,
    marriages,
    people,
  };
}

/**
 * @param {object} payload
 */
export function parseCurrentUser(payload) {
  const user = payload?.users?.[0] || payload?.user || null;
  if (!user) return null;
  return {
    personId: normalizePid(user.personId) || user.personId || null,
    displayName: user.displayName || user.fullName || user.contactName || null,
    treeUserId: user.treeUserId || null,
  };
}

/**
 * Follow FamilySearch merge redirects (HTTP 301/404 with Location).
 * @param {Headers | Record<string, string>} headers
 */
export function mergedPidFromHeaders(headers) {
  const location =
    typeof headers?.get === 'function'
      ? headers.get('Location') || headers.get('location')
      : headers?.Location || headers?.location;
  if (!location) return null;
  const match = String(location).match(/\/persons\/([^/?#]+)/i);
  return match ? normalizePid(match[1]) : normalizePid(location);
}
