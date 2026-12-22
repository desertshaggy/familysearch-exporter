/**
 * Keep People progress counts and the progress-bar percent consistent.
 * The displayed fetched count never exceeds the total.
 *
 * @param {number} peopleFetched
 * @param {number} peopleTotal
 */
export function normalizePeopleProgress(peopleFetched = 0, peopleTotal = 0) {
  const fetched = Math.max(0, Number(peopleFetched) || 0);
  const total = Math.max(fetched, Math.max(0, Number(peopleTotal) || 0));
  const percent = total > 0 ? Math.min(100, Math.round((fetched / total) * 100)) : 0;
  return {
    peopleFetched: fetched,
    peopleTotal: total,
    peoplePercent: percent,
  };
}

/**
 * @param {number} peopleFetched
 * @param {number} peopleTotal
 */
export function formatPeopleProgress(peopleFetched = 0, peopleTotal = 0) {
  const { peopleFetched: fetched, peopleTotal: total } = normalizePeopleProgress(
    peopleFetched,
    peopleTotal,
  );
  return total ? `${fetched} / ${total}` : String(fetched);
}

/**
 * Unique spouses and children who are not already in the ancestor set.
 *
 * @param {Iterable<{ spousePids?: string[], childPids?: string[], families?: { spousePids?: string[], childPids?: string[] } }>} bundles
 * @param {Set<string>} ancestorIds
 */
export function collectFamilyMemberPids(bundles, ancestorIds) {
  const extra = new Set();
  for (const bundle of bundles) {
    const spousePids = bundle.families?.spousePids || bundle.spousePids || [];
    const childPids = bundle.families?.childPids || bundle.childPids || [];
    for (const pid of [...spousePids, ...childPids]) {
      if (pid && !ancestorIds.has(pid)) extra.add(pid);
    }
  }
  return extra;
}
