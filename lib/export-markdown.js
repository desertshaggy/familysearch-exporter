import { GAP_LABELS } from './research-gaps.js';
import { buildJsonExport } from './export-json.js';

function line(label, value) {
  if (value == null || value === '') return null;
  return `- **${label}:** ${value}`;
}

function formatVital(label, vital) {
  if (!vital) return null;
  const date = vital.date?.original || vital.date?.normalized;
  const place = vital.place?.original || vital.place?.normalized;
  if (!date && !place) return null;
  const normalizedBits = [];
  if (vital.date?.normalized && vital.date.normalized !== vital.date.original) {
    normalizedBits.push(vital.date.normalized);
  }
  if (vital.place?.normalized && vital.place.normalized !== vital.place.original) {
    normalizedBits.push(vital.place.normalized);
  }
  const main = [date, place].filter(Boolean).join(', ');
  const extra = normalizedBits.length ? ` _(normalized: ${normalizedBits.join('; ')})_` : '';
  return `- **${label}:** ${main}${extra}`;
}

function generationTitle(generation) {
  if (generation === 0) return 'Generation 0 — Starting person';
  if (generation === 1) return 'Generation 1 — Parents';
  if (generation === 2) return 'Generation 2 — Grandparents';
  if (generation === 3) return 'Generation 3 — Great-grandparents';
  return `Generation ${generation} — ${generation - 2}× great-grandparents`;
}

/**
 * @param {object} model
 */
export function buildMarkdownDossier(model) {
  const doc = buildJsonExport(model);
  const { metadata, persons, researchGaps } = doc;
  const lines = [];

  lines.push('# Ancestry Research Dossier');
  lines.push('');
  lines.push('Prepared for Ancestry Researcher from a signed-in FamilySearch session.');
  lines.push('');
  lines.push('## Export details');
  lines.push('');
  lines.push(line('Root person', `${metadata.rootName || 'Unknown'} (\`${metadata.rootPid}\`)`));
  lines.push(line('Exported at', metadata.exportedAt));
  lines.push(line('Ancestor generations requested', String(metadata.generationsRequested)));
  lines.push(
    line(
      'Scope',
      metadata.options.directAncestorsOnly
        ? 'Direct ancestors only'
        : 'Direct ancestors plus spouses and children',
    ),
  );
  lines.push(line('Memories included', metadata.options.includeMemories ? 'Yes' : 'No'));
  lines.push(line('People', String(metadata.counts.persons)));
  lines.push(line('Unique sources', String(metadata.counts.sources)));
  if (metadata.partial) {
    lines.push('- **Partial export:** the run was cancelled or stopped before every person was fetched.');
  }
  lines.push('');

  const byGeneration = new Map();
  for (const person of persons) {
    const gens = person.generations?.length ? person.generations : [0];
    for (const generation of gens) {
      if (!byGeneration.has(generation)) byGeneration.set(generation, []);
      byGeneration.get(generation).push(person);
    }
  }

  const generations = [...byGeneration.keys()].sort((a, b) => a - b);
  for (const generation of generations) {
    lines.push(`## ${generationTitle(generation)}`);
    lines.push('');
    const group = byGeneration.get(generation).sort((a, b) => {
      const ahnA = Math.min(...(a.ahnentafelNumbers?.length ? a.ahnentafelNumbers : [9999]));
      const ahnB = Math.min(...(b.ahnentafelNumbers?.length ? b.ahnentafelNumbers : [9999]));
      return ahnA - ahnB;
    });
    const seen = new Set();
    for (const person of group) {
      if (seen.has(person.pid)) continue;
      seen.add(person.pid);
      lines.push(...renderPerson(person, generation));
    }
  }

  const extras = persons.filter((person) => person.role && person.role !== 'ancestor' && person.role !== 'root');
  if (extras.length) {
    lines.push('## Family-group members (spouses and children)');
    lines.push('');
    for (const person of extras) {
      lines.push(...renderPerson(person, null));
    }
  }

  lines.push('## Research gaps and brick walls');
  lines.push('');
  if (!researchGaps.length) {
    lines.push('No automatic gaps were flagged in this export.');
    lines.push('');
  } else {
    lines.push(
      'These ancestors are missing parents, vital dates or places, or attached sources. Investigate earlier generations first when a brick wall blocks a line.',
    );
    lines.push('');
    let currentGen = null;
    for (const gap of researchGaps) {
      if (gap.generation !== currentGen) {
        currentGen = gap.generation;
        lines.push(`### Generation ${currentGen}`);
        lines.push('');
      }
      const labels = gap.reasons.map((reason) => GAP_LABELS[reason] || reason).join('; ');
      const ahn = gap.ahnentafelNumbers?.length
        ? ` · Ahnentafel ${gap.ahnentafelNumbers.join(', ')}`
        : '';
      lines.push(
        `- **${gap.fullName || 'Unknown'}** (\`${gap.pid}\`${ahn}): ${labels}. [FamilySearch](${gap.familySearchUrl})`,
      );
    }
    lines.push('');
  }

  return `${lines.filter((item) => item != null).join('\n')}\n`;
}

function renderPerson(person, generation) {
  const lines = [];
  const ahn = person.ahnentafelNumbers?.length
    ? ` · Ahnentafel ${person.ahnentafelNumbers.join(', ')}`
    : '';
  const collapse =
    person.ahnentafelNumbers?.length > 1 ? ' · pedigree collapse (appears on multiple lines)' : '';
  lines.push(`### ${person.fullName || 'Unknown'} (\`${person.pid}\`)`);
  lines.push('');
  lines.push(line('FamilySearch', person.familySearchUrl));
  lines.push(line('Sex', person.sex));
  lines.push(line('Lifespan', person.lifespan));
  lines.push(line('Living', person.living ? 'Yes' : 'No'));
  if (generation != null) {
    lines.push(line('Generations', (person.generations || []).join(', ')));
  }
  if (ahn) lines.push(`- **Pedigree:**${ahn}${collapse}`);
  lines.push(formatVital('Birth', person.vitals?.birth));
  lines.push(formatVital('Christening', person.vitals?.christening));
  lines.push(formatVital('Death', person.vitals?.death));
  lines.push(formatVital('Burial', person.vitals?.burial));

  const father = person.parentPids?.father;
  const mother = person.parentPids?.mother;
  if (father || mother) {
    lines.push(line('Parents', [father && `father \`${father}\``, mother && `mother \`${mother}\``].filter(Boolean).join('; ')));
  }
  if (person.spousePids?.length) {
    lines.push(line('Spouses', person.spousePids.map((pid) => `\`${pid}\``).join(', ')));
  }
  if (person.childPids?.length) {
    lines.push(line('Children', person.childPids.map((pid) => `\`${pid}\``).join(', ')));
  }

  if (person.otherFacts?.length) {
    lines.push('- **Other facts:**');
    for (const fact of person.otherFacts) {
      const bits = [
        fact.type,
        fact.date?.original || fact.date?.normalized,
        fact.place?.original || fact.place?.normalized,
        fact.value,
      ].filter(Boolean);
      lines.push(`  - ${bits.join(' · ')}`);
    }
  }

  if (person.notes?.length) {
    lines.push('- **Notes:**');
    for (const note of person.notes) {
      const subject = note.subject ? `${note.subject}: ` : '';
      lines.push(`  - ${subject}${note.text}`);
    }
  }

  if (person.sources?.length) {
    lines.push('- **Sources:**');
    for (const source of person.sources) {
      const title = source.title || source.sourceId;
      const url = source.url ? ` — ${source.url}` : '';
      lines.push(`  - ${title}${url}`);
      if (source.citation) lines.push(`    - Citation: ${source.citation}`);
      if (source.reasonToBelieve) lines.push(`    - Reason attached: ${source.reasonToBelieve}`);
      if (source.tags?.length) lines.push(`    - Linked facts: ${source.tags.join(', ')}`);
      if (source.notes?.length) lines.push(`    - Notes: ${source.notes.join(' ')}`);
    }
  } else {
    lines.push('- **Sources:** none attached');
  }

  if (person.memories?.length) {
    lines.push('- **Memories:**');
    for (const memory of person.memories) {
      const title = memory.title || memory.memoryId || 'Untitled memory';
      const url = memory.url || memory.imageUrl;
      lines.push(`  - ${title}${memory.type ? ` (${memory.type})` : ''}${url ? ` — ${url}` : ''}`);
      if (memory.description) lines.push(`    - ${memory.description}`);
    }
  }

  lines.push('');
  return lines.filter((item) => item != null);
}
