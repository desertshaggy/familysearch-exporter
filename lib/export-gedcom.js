/**
 * GEDCOM 5.5.1 export with INDI, FAM, and SOUR records.
 */

import { buildSourcesIndex } from './export-json.js';
import { filterAttachedSources, isFamilyTreePlaceholderSource } from './parsers.js';

function gedcomEscape(value) {
  return String(value ?? '').replace(/@/g, '@@');
}

function wrapLine(tag, value, xref) {
  const prefix = xref ? `${xref} ${tag}` : `1 ${tag}`;
  const text = gedcomEscape(value);
  if (!text) return [`${prefix}`];
  const chunks = [];
  const firstLimit = 248 - prefix.length;
  if (text.length <= firstLimit) return [`${prefix} ${text}`];
  chunks.push(`${prefix} ${text.slice(0, firstLimit)}`);
  let rest = text.slice(firstLimit);
  while (rest.length) {
    chunks.push(`2 CONC ${rest.slice(0, 240)}`);
    rest = rest.slice(240);
  }
  return chunks;
}

function pushEvent(lines, tag, vital) {
  if (!vital) return;
  const date = vital.date?.original || vital.date?.normalized;
  const place = vital.place?.original || vital.place?.normalized;
  if (!date && !place) return;
  lines.push(`1 ${tag}`);
  if (date) lines.push(`2 DATE ${gedcomEscape(date)}`);
  if (place) lines.push(...wrapLine('PLAC', place).map((row) => row.replace(/^1 PLAC/, '2 PLAC')));
}

function xrefId(prefix, index) {
  return `@${prefix}${index}@`;
}

/**
 * @param {object} model
 */
export function buildGedcom(model) {
  const persons = (model.persons || []).map((person) => ({
    ...person,
    sources: filterAttachedSources(person.sources),
  }));
  const sourcesIndex = Object.fromEntries(
    Object.entries(
      model.sourcesIndex && Object.keys(model.sourcesIndex).length
        ? model.sourcesIndex
        : buildSourcesIndex(persons),
    ).filter(([sourceId, source]) => !isFamilyTreePlaceholderSource({ ...(source || {}), sourceId })),
  );
  const lines = [];

  lines.push('0 HEAD');
  lines.push('1 SOUR FamilySearchAncestryExporter');
  lines.push('2 NAME FamilySearch Ancestry Exporter');
  lines.push('2 VERS 1.0.0');
  lines.push('1 DEST ANY');
  lines.push(`1 DATE ${gedcomDate(model.metadata?.exportedAt)}`);
  lines.push('1 GEDC');
  lines.push('2 VERS 5.5.1');
  lines.push('2 FORM LINEAGE-LINKED');
  lines.push('1 CHAR UTF-8');
  if (model.metadata?.rootPid) {
    lines.push(`1 NOTE Root person ${model.metadata.rootPid} ${model.metadata.rootName || ''}`.trim());
  }

  const personXref = new Map();
  persons.forEach((person, index) => {
    personXref.set(person.pid, xrefId('I', index + 1));
  });

  const sourceIds = Object.keys(sourcesIndex);
  const sourceXref = new Map();
  sourceIds.forEach((sourceId, index) => {
    sourceXref.set(sourceId, xrefId('S', index + 1));
  });

  const families = buildFamilies(persons, model.families);
  const familyXref = new Map();
  families.forEach((family, index) => {
    familyXref.set(family.id, xrefId('F', index + 1));
  });

  for (const person of persons) {
    const xref = personXref.get(person.pid);
    lines.push(`0 ${xref} INDI`);
    const surname = person.surname || '';
    const given = person.givenName || person.fullName || 'Unknown';
    lines.push(`1 NAME ${gedcomEscape(given)} /${gedcomEscape(surname)}/`);
    if (person.givenName) lines.push(`2 GIVN ${gedcomEscape(person.givenName)}`);
    if (person.surname) lines.push(`2 SURN ${gedcomEscape(person.surname)}`);
    if (person.sex === 'Male') lines.push('1 SEX M');
    else if (person.sex === 'Female') lines.push('1 SEX F');
    else lines.push('1 SEX U');
    lines.push(`1 REFN ${gedcomEscape(person.pid)}`);
    lines.push('2 TYPE FamilySearch');
    if (person.familySearchUrl) {
      lines.push(...wrapLine('_FSURL', person.familySearchUrl));
    }
    if (person.ahnentafelNumbers?.length) {
      lines.push(`1 NOTE Ahnentafel ${person.ahnentafelNumbers.join(', ')}`);
    }
    pushEvent(lines, 'BIRT', person.vitals?.birth);
    pushEvent(lines, 'CHR', person.vitals?.christening);
    pushEvent(lines, 'DEAT', person.vitals?.death);
    pushEvent(lines, 'BURI', person.vitals?.burial);

    for (const fact of person.otherFacts || []) {
      const tag = factTag(fact.type);
      lines.push(`1 ${tag}`);
      if (fact.value) lines.push(...wrapLine('NOTE', fact.value).map((row) => row.replace(/^1 NOTE/, '2 NOTE')));
      const date = fact.date?.original || fact.date?.normalized;
      const place = fact.place?.original || fact.place?.normalized;
      if (date) lines.push(`2 DATE ${gedcomEscape(date)}`);
      if (place) lines.push(`2 PLAC ${gedcomEscape(place)}`);
    }

    for (const note of person.notes || []) {
      const text = [note.subject, note.text].filter(Boolean).join(': ');
      if (text) lines.push(...wrapLine('NOTE', text));
    }

    for (const source of person.sources || []) {
      const sx = sourceXref.get(source.sourceId);
      if (!sx) continue;
      lines.push(`1 SOUR ${sx}`);
      if (source.citation) {
        lines.push(...wrapLine('PAGE', source.citation).map((row) => row.replace(/^1 PAGE/, '2 PAGE')));
      }
      if (source.reasonToBelieve) {
        lines.push(...wrapLine('NOTE', source.reasonToBelieve).map((row) => row.replace(/^1 NOTE/, '2 NOTE')));
      }
    }

    const asChild = families.filter(
      (family) => family.husbandPid === person.parentPids?.father || family.wifePid === person.parentPids?.mother,
    );
    for (const family of asChild) {
      if (
        (person.parentPids?.father && family.husbandPid && family.husbandPid !== person.parentPids.father) ||
        (person.parentPids?.mother && family.wifePid && family.wifePid !== person.parentPids.mother)
      ) {
        continue;
      }
      const fx = familyXref.get(family.id);
      if (fx) lines.push(`1 FAMC ${fx}`);
    }

    const asSpouse = families.filter(
      (family) => family.husbandPid === person.pid || family.wifePid === person.pid,
    );
    for (const family of asSpouse) {
      const fx = familyXref.get(family.id);
      if (fx) lines.push(`1 FAMS ${fx}`);
    }
  }

  for (const family of families) {
    const xref = familyXref.get(family.id);
    lines.push(`0 ${xref} FAM`);
    if (family.husbandPid && personXref.has(family.husbandPid)) {
      lines.push(`1 HUSB ${personXref.get(family.husbandPid)}`);
    }
    if (family.wifePid && personXref.has(family.wifePid)) {
      lines.push(`1 WIFE ${personXref.get(family.wifePid)}`);
    }
    for (const childPid of family.childPids || []) {
      if (personXref.has(childPid)) lines.push(`1 CHIL ${personXref.get(childPid)}`);
    }
    if (family.marriage) {
      lines.push('1 MARR');
      const date = family.marriage.date?.original || family.marriage.date?.normalized;
      const place = family.marriage.place?.original || family.marriage.place?.normalized;
      if (date) lines.push(`2 DATE ${gedcomEscape(date)}`);
      if (place) lines.push(`2 PLAC ${gedcomEscape(place)}`);
    }
  }

  for (const sourceId of sourceIds) {
    const source = sourcesIndex[sourceId];
    const xref = sourceXref.get(sourceId);
    lines.push(`0 ${xref} SOUR`);
    if (source.title) lines.push(...wrapLine('TITL', source.title));
    if (source.citation) {
      const citation = gedcomEscape(source.citation);
      lines.push(`1 TEXT ${citation.slice(0, 240)}`);
      let rest = citation.slice(240);
      while (rest.length) {
        lines.push(`2 CONC ${rest.slice(0, 240)}`);
        rest = rest.slice(240);
      }
    }
    if (source.url) lines.push(...wrapLine('NOTE', source.url));
    lines.push(`1 REFN ${gedcomEscape(sourceId)}`);
    lines.push('2 TYPE FamilySearch');
  }

  lines.push('0 TRLR');
  return `${lines.join('\n')}\n`;
}

function gedcomDate(iso) {
  const date = iso ? new Date(iso) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  const months = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  return `${date.getUTCDate()} ${months[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}

function factTag(type) {
  const map = {
    Residence: 'RESI',
    Occupation: 'OCCU',
    Immigration: 'IMMI',
    Emigration: 'EMIG',
    Naturalization: 'NATU',
    Census: 'CENS',
    MilitaryService: 'MILI',
    Religion: 'RELI',
    Education: 'EDUC',
  };
  return map[type] || 'EVEN';
}

function buildFamilies(persons, provided) {
  if (provided?.length) return provided;
  /** @type {Map<string, object>} */
  const families = new Map();

  function key(husbandPid, wifePid) {
    return `${husbandPid || ''}#${wifePid || ''}`;
  }

  for (const person of persons) {
    const father = person.parentPids?.father || null;
    const mother = person.parentPids?.mother || null;
    if (father || mother) {
      const id = key(father, mother);
      if (!families.has(id)) {
        families.set(id, {
          id,
          husbandPid: father,
          wifePid: mother,
          childPids: [],
          marriage: null,
        });
      }
      const family = families.get(id);
      if (!family.childPids.includes(person.pid)) family.childPids.push(person.pid);
    }

    for (const spousePid of person.spousePids || []) {
      const self = persons.find((item) => item.pid === person.pid);
      const spouse = persons.find((item) => item.pid === spousePid);
      let husbandPid = null;
      let wifePid = null;
      if (self?.sex === 'Male' || spouse?.sex === 'Female') {
        husbandPid = self?.sex === 'Female' ? spousePid : person.pid;
        wifePid = husbandPid === person.pid ? spousePid : person.pid;
      } else if (self?.sex === 'Female' || spouse?.sex === 'Male') {
        wifePid = self?.sex === 'Male' ? spousePid : person.pid;
        husbandPid = wifePid === person.pid ? spousePid : person.pid;
      } else {
        husbandPid = person.pid;
        wifePid = spousePid;
      }
      const id = key(husbandPid, wifePid);
      if (!families.has(id)) {
        families.set(id, {
          id,
          husbandPid,
          wifePid,
          childPids: [],
          marriage: person.marriages?.find((item) => item.spousePid === spousePid)?.marriage || null,
        });
      }
    }
  }

  return [...families.values()];
}
