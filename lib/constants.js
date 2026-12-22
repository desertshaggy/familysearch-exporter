/** Schema version for the Ancestry Researcher JSON export. */
export const SCHEMA_VERSION = '1.0.0';

export const FS_ORIGIN = 'https://www.familysearch.org';
export const FS_ORIGINS = [
  'https://www.familysearch.org',
  'https://familysearch.org',
];

export const SESSION_COOKIE = 'fssessionid';

export const DEFAULT_GENERATIONS = 6;
export const MIN_GENERATIONS = 1;
export const MAX_GENERATIONS = 12;

/** FamilySearch ancestry queries accept at most 8 ancestor generations. */
export const ANCESTRY_MAX_GENERATIONS = 8;

export const DEFAULT_CONCURRENCY = 2;
export const DEFAULT_MIN_INTERVAL_MS = 280;
export const MAX_RETRIES = 5;
export const BASE_BACKOFF_MS = 1000;
export const MAX_BACKOFF_MS = 30000;

export const ACCEPT_FS_JSON = 'application/x-fs-v1+json';
export const ACCEPT_GEDCOMX_JSON = 'application/x-gedcomx-v1+json';

export const PERSON_URL = (pid) =>
  `${FS_ORIGIN}/tree/person/details/${encodeURIComponent(pid)}`;

export const SOURCE_PAGE_URL = (sourceId) =>
  `${FS_ORIGIN}/tree/sources/viewedit/${encodeURIComponent(sourceId)}`;
