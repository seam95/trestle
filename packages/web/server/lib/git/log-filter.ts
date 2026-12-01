import { isString } from '../shared/guards.js';
import type { Application, Query } from '../shared/http-contracts.js';
import type { getLog } from './service.js';
import type { GitCommandResult, LogOptions } from './service-contracts.js';

const INVALID_FILTER_CODE = 'invalid_argument';
const QUERY_CANDIDATE_LIMIT = 50;
const MAX_COUNT_LIMIT = 500;
const HEX_PREFIX_PATTERN = /^[0-9a-fA-F]{4,40}$/;
const OBJECT_ID_PATTERN = /^[0-9a-f]{40,64}$/;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})?$/;
const formatLogEntry = (paged: boolean) =>
  `--pretty=format:%x1e%H%x1f%P%x1f%an%x1f%ae%x1f%${paged ? 'cd' : 'ad'}%x1f%s%x1f%D`;

const CURSOR_PATTERN = /^(\d{1,2}):(\d{1,10})$/;
const REF_FORMAT_ARGUMENT = '--format=%(refname:short)%00%(objectname)%00%(*objectname)';

export interface LogEntry {
  hash: string;
  date: string;
  message: string;
  refs: string;
  body: string;
  author_name: string;
  author_email: string;
  filesChanged: number;
  insertions: number;
  deletions: number;
  parents: string[];
}

export interface FilteredLog {
  all: LogEntry[];
  latest: LogEntry | null;
  total: number;
  hasMore?: boolean;
  nextCursor?: string;
}

export interface GitLogReadContext {
  runGitCommand: (args: string[]) => Promise<GitCommandResult>;
  runLog: (args: string[]) => Promise<string>;
}

const LOG_QUERY_KEYS = [
  'maxCount', 'from', 'to', 'file', 'all',
  'query', 'ref', 'author', 'path', 'since', 'until', 'noMerges', 'cursor',
];

const invalidFilter = (message: string) => Object.assign(new Error(message), { code: INVALID_FILTER_CODE });

const parseLogCursor = (value: string) => {
  const parts = CURSOR_PATTERN.exec(value);
  const candidateOffset = Number(parts?.[1]);
  if (!parts || candidateOffset > QUERY_CANDIDATE_LIMIT) throw invalidFilter('Invalid log cursor');
  return { candidateOffset, matchOffset: Number(parts[2]) };
};

const textOf = (value: Query[string]) => (isString(value) ? value : undefined);

const assertSingleStringValues = (query: Query) => {
  for (const key of LOG_QUERY_KEYS) {
    const value = query[key];
    if (value !== undefined && !isString(value)) throw invalidFilter(`${key} must be a single string value`);
  }
};

const assertNoStructuredParameterNames = (query: Query) => {
  for (const key of Object.keys(query)) {
    const bracket = key.indexOf('[');
    const dot = key.indexOf('.');
    const separator = bracket === -1 ? dot : dot === -1 ? bracket : Math.min(bracket, dot);
    if (separator <= 0) continue;
    const base = key.slice(0, separator);
    if (LOG_QUERY_KEYS.includes(base)) throw invalidFilter(`${base} must be a single string value`);
  }
};

export const normalizeLogTextFilter = (value: string | undefined): string | null | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return trimmed.includes('\0') ? null : trimmed;
};

export const normalizeLogRefFilter = (value: string | undefined): string | null | undefined => {
  const trimmed = normalizeLogTextFilter(value);
  if (trimmed === undefined || trimmed === null) return trimmed;
  if (trimmed.startsWith('-')) return null;
  for (const character of trimmed) {
    const code = character.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) return null;
  }
  return trimmed;
};

const isCalendarDay = (year: number, month: number, day: number) => {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

export const normalizeLogDateFilter = (
  value: string | undefined, bound: 'since' | 'until',
): string | null | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const dateOnly = DATE_ONLY_PATTERN.exec(trimmed);
  if (dateOnly) {
    const [, year, month, day] = dateOnly;
    if (!isCalendarDay(Number(year), Number(month), Number(day))) return null;
    return `${trimmed}T${bound === 'until' ? '23:59:59' : '00:00:00'}`;
  }
  if (!ISO_TIMESTAMP_PATTERN.test(trimmed) || Number.isNaN(Date.parse(trimmed))) return null;
  return trimmed;
};

export const buildLogPathFilterPathspec = (value: string | undefined): string | null | undefined => {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  if (trimmed.includes('\0')) return null;
  const normalized = trimmed.replace(/\\/g, '/');
  if (normalized.split('/').includes('..')) return null;
  const escaped = normalized.replace(/[*?[\]]/g, (character) => `\\${character}`);
  return `:(icase)*${escaped}*`;
};

export const resolveLogMaxCount = (value: string | undefined) => {
  const parsed = value ? Number.parseInt(value, 10) : Number.NaN;
  return Number.isFinite(parsed) ? Math.min(Math.max(parsed, 1), MAX_COUNT_LIMIT) : undefined;
};

const parseLogEntries = (rawLog: string): LogEntry[] => {
  const entries: LogEntry[] = [];
  for (const record of rawLog.split('\x1e')) {
    const trimmed = record.trim();
    if (!trimmed) continue;
    const lines = trimmed.split('\n').filter((line) => line.trim().length > 0);
    const header = lines.shift() || '';
    const [hash, parentsRaw, authorName, authorEmail, date, message, refsRaw] = header.split('\x1f');
    if (!hash) continue;

    let filesChanged = 0;
    let insertions = 0;
    let deletions = 0;
    for (const line of lines) {
      const filesMatch = line.match(/(\d+)\s+files?\s+changed/);
      const insertMatch = line.match(/(\d+)\s+insertions?\(\+\)/);
      const deleteMatch = line.match(/(\d+)\s+deletions?\(-\)/);
      if (filesMatch) filesChanged = parseInt(filesMatch[1] ?? '', 10);
      if (insertMatch) insertions = parseInt(insertMatch[1] ?? '', 10);
      if (deleteMatch) deletions = parseInt(deleteMatch[1] ?? '', 10);
    }

    entries.push({
      hash,
      date: date || '',
      message: message || '',
      refs: refsRaw ? refsRaw.trim() : '',
      body: '',
      author_name: authorName || '',
      author_email: authorEmail || '',
      filesChanged,
      insertions,
      deletions,
      parents: parentsRaw ? parentsRaw.trim().split(' ').filter(Boolean) : [],
    });
  }
  return entries;
};

const logEntryTime = (entry: LogEntry) => {
  const time = Date.parse(entry.date);
  return Number.isNaN(time) ? 0 : time;
};

const orderedCandidates = (candidates: LogEntry[], query: string) => {
  const unique = new Map(candidates.map((entry) => [entry.hash, entry]));
  const prefix = HEX_PREFIX_PATTERN.test(query) ? query.toLowerCase() : null;
  const isHashHit = (entry: LogEntry) => prefix !== null && entry.hash.startsWith(prefix);
  return [...unique.values()].sort((left, right) => {
    const rank = Number(isHashHit(right)) - Number(isHashHit(left));
    return rank || logEntryTime(right) - logEntryTime(left) || left.hash.localeCompare(right.hash);
  });
};

const repositoryHasNoCommits = async (context: GitLogReadContext) => {
  const head = await context.runGitCommand(['symbolic-ref', '--quiet', 'HEAD']);
  if (!head.success) return false;
  const revisions = await context.runGitCommand(['rev-list', '--all', '--max-count=1']);
  if (!revisions.success) throw new Error(revisions.message || 'Failed to list repository revisions');
  return revisions.stdout.trim() === '';
};

const resolveLogRefCommit = async (context: GitLogReadContext, ref: string) => {
  const probe = await context.runGitCommand([
    'rev-parse', '--verify', '--quiet', '--end-of-options', `${ref}^{commit}`,
  ]);
  const commit = probe.stdout.trim();
  if (probe.success && commit) return commit;
  if (probe.success || probe.exitCode === 1) {
    throw Object.assign(new Error(`Revision '${ref}' not found`), { code: 'revision_not_found' });
  }
  throw new Error(probe.message || 'Failed to verify revision');
};

const resolveLogRefCommitOrNoCommits = async (context: GitLogReadContext, ref: string) => {
  try {
    return await resolveLogRefCommit(context, ref);
  } catch (error) {
    const noCommits = errorFields(error)?.code === 'revision_not_found' && (await repositoryHasNoCommits(context));
    if (!noCommits) throw error;
    return null;
  }
};

const resolveLogCommitCandidate = async (
  context: GitLogReadContext, objectId: string,
): Promise<string | null> => {
  const probe = await context.runGitCommand([
    'rev-parse', '--verify', '--quiet', '--end-of-options', `${objectId}^{commit}`,
  ]);
  const commit = probe.stdout.trim().toLowerCase();
  if (probe.success && OBJECT_ID_PATTERN.test(commit)) return commit;
  if (probe.success || probe.exitCode === 1) return null;
  throw new Error(probe.message || 'Failed to resolve a commit candidate');
};

const collectLogQueryCandidates = async (
  context: GitLogReadContext, query: string, refCommit: string | undefined,
) => {
  const candidates: string[] = [];
  const seen = new Set<string>();
  const add = (hash: string) => {
    const normalized = hash.trim().toLowerCase();
    if (!OBJECT_ID_PATTERN.test(normalized) || seen.has(normalized)) return;
    if (candidates.length >= QUERY_CANDIDATE_LIMIT) return;
    seen.add(normalized);
    candidates.push(normalized);
  };

  if (HEX_PREFIX_PATTERN.test(query)) {
    const disambiguated = await context.runGitCommand(['rev-parse', `--disambiguate=${query}`]);
    if (!disambiguated.success) throw new Error(disambiguated.message || 'Failed to resolve commit hash candidates');
    disambiguated.stdout.split('\n').forEach(add);
  }

  const refs = await context.runGitCommand([
    'for-each-ref', REF_FORMAT_ARGUMENT, 'refs/heads', 'refs/remotes', 'refs/tags',
  ]);
  if (!refs.success) throw new Error(refs.message || 'Failed to list repository references');
  const needle = query.toLowerCase();
  for (const line of refs.stdout.split('\n')) {
    if (!line.trim()) continue;
    const [name, objectName, peeledName] = line.split('\0');
    if (!name || !name.toLowerCase().includes(needle)) continue;
    add(peeledName || objectName || '');
  }

  if (!refCommit) return candidates;
  const reachable: string[] = [];
  const reachableSeen = new Set<string>();
  for (const candidate of candidates) {
    const commit = await resolveLogCommitCandidate(context, candidate);
    if (!commit || reachableSeen.has(commit)) continue;
    const ancestry = await context.runGitCommand(['merge-base', '--is-ancestor', commit, refCommit]);
    if (ancestry.success) {
      reachableSeen.add(commit);
      reachable.push(commit);
      continue;
    }
    if (ancestry.exitCode !== 1) throw new Error(ancestry.message || 'Failed to test commit ancestry');
  }
  return reachable;
};

const collectLogQueryEntries = async (
  context: GitLogReadContext,
  query: string,
  refCommit: string | undefined,
  filterArgs: string[],
  pathspec: string | undefined,
  format: string,
) => {
  const candidates = await collectLogQueryCandidates(context, query, refCommit);
  if (candidates.length === 0) return [];
  const args = [
    'log',
    '--no-walk=unsorted',
    '--date=iso',
    format,
    '--shortstat',
    ...filterArgs,
    ...candidates,
  ];
  if (pathspec) args.push('--', pathspec);
  return parseLogEntries(await context.runLog(args));
};

const isFilterPresent = (value: string | null | undefined) => value !== undefined;

export const readFilteredLog = async (
  options: LogOptions, maxCount: number, context: GitLogReadContext,
): Promise<FilteredLog> => {
  const query = normalizeLogTextFilter(options.query);
  if (query === null) throw invalidFilter('The query filter is not a searchable string');
  const ref = normalizeLogRefFilter(options.ref);
  if (ref === null) throw invalidFilter('The ref filter is not a valid revision name');
  const author = normalizeLogTextFilter(options.author);
  if (author === null) throw invalidFilter('The author filter is not a searchable string');
  const pathspec = buildLogPathFilterPathspec(options.path);
  if (pathspec === null) throw invalidFilter('The path filter must stay inside the repository');
  const since = normalizeLogDateFilter(options.since, 'since');
  if (since === null) throw invalidFilter('The since filter must be a YYYY-MM-DD date or ISO 8601 timestamp');
  const until = normalizeLogDateFilter(options.until, 'until');
  if (until === null) throw invalidFilter('The until filter must be a YYYY-MM-DD date or ISO 8601 timestamp');
  const noMerges = options.noMerges === true;
  const hasFilters = [query, ref, author, pathspec, since, until].some(isFilterPresent) || noMerges;
  const paged = options.cursor !== undefined;
  const { candidateOffset, matchOffset } = parseLogCursor(options.cursor ?? '0:0');
  const format = formatLogEntry(paged);

  const refCommit = ref ? await resolveLogRefCommitOrNoCommits(context, ref) : undefined;
  if (refCommit === null) return { all: [], latest: null, total: 0, hasMore: false };

  const filterArgs: string[] = [];
  if (noMerges) filterArgs.push('--no-merges');
  if (author) filterArgs.push('--fixed-strings', '--regexp-ignore-case', `--author=${author}`);
  if (since) filterArgs.push(`--since-as-filter=${since}`);
  if (until) filterArgs.push(`--until=${until}`);

  const candidates = query
    ? orderedCandidates(await collectLogQueryEntries(context, query, refCommit, filterArgs, pathspec, format), query)
    : [];
  const consumedCandidates = Math.min(candidateOffset + maxCount, candidates.length);
  const entries = candidates.slice(candidateOffset, consumedCandidates);
  let nextCursor: string | undefined;
  if (consumedCandidates < candidates.length) {
    nextCursor = `${consumedCandidates}:${matchOffset}`;
  } else {
    const fetchCount = maxCount - entries.length + candidates.length + Number(hasFilters || paged);
    const logArgs = [
      'log', `--max-count=${fetchCount}`, `--skip=${matchOffset}`, refCommit ?? '--all',
      '--topo-order', '--date=iso', format, '--shortstat', ...filterArgs,
    ];
    if (query) logArgs.push('--fixed-strings', '--regexp-ignore-case', `--grep=${query}`);
    if (pathspec) logArgs.push('--', pathspec);

    const candidateHashes = new Set(candidates.map((entry) => entry.hash));
    let index = matchOffset;
    for (const entry of parseLogEntries(await context.runLog(logArgs))) {
      if (!candidateHashes.has(entry.hash)) {
        if (entries.length === maxCount) {
          nextCursor = `${consumedCandidates}:${index}`;
          break;
        }
        entries.push(entry);
      }
      index += 1;
    }
  }

  const log: FilteredLog = { all: entries, latest: entries[0] || null, total: entries.length };
  if (hasFilters || paged) log.hasMore = nextCursor !== undefined;
  if (paged && nextCursor !== undefined) log.nextCursor = nextCursor;
  return log;
};

const hasLogFilters = (options: LogOptions) => [
  normalizeLogTextFilter(options.query),
  normalizeLogRefFilter(options.ref),
  normalizeLogTextFilter(options.author),
  buildLogPathFilterPathspec(options.path),
  normalizeLogDateFilter(options.since, 'since'),
  normalizeLogDateFilter(options.until, 'until'),
].some(isFilterPresent) || options.noMerges === true;

export const assertLogFiltersNeedAll = (options: LogOptions) => {
  if (options.all !== true && (options.cursor !== undefined || hasLogFilters(options))) {
    throw invalidFilter('log filters and pagination require all=true');
  }
};

export const parseLogRequest = (query: Query): LogOptions => {
  assertSingleStringValues(query);
  assertNoStructuredParameterNames(query);
  const options: LogOptions = {
    maxCount: resolveLogMaxCount(textOf(query.maxCount)),
    from: textOf(query.from),
    to: textOf(query.to),
    file: textOf(query.file),
    all: textOf(query.all) === 'true',
  };

  const search = normalizeLogTextFilter(textOf(query.query));
  if (search === null) throw invalidFilter('query must be a searchable string');
  if (search) options.query = search;

  const ref = normalizeLogRefFilter(textOf(query.ref));
  if (ref === null) throw invalidFilter('ref must be a branch, tag or commit name');
  if (ref) options.ref = ref;

  const author = normalizeLogTextFilter(textOf(query.author));
  if (author === null) throw invalidFilter('author must be a searchable string');
  if (author) options.author = author;

  const pathFilter = normalizeLogTextFilter(textOf(query.path));
  if (pathFilter === null || (pathFilter !== undefined && buildLogPathFilterPathspec(pathFilter) === null)) {
    throw invalidFilter('path must name a path inside the repository');
  }
  if (pathFilter) options.path = pathFilter;

  const since = normalizeLogDateFilter(textOf(query.since), 'since');
  if (since === null) throw invalidFilter('since must be a YYYY-MM-DD date or ISO 8601 timestamp');
  if (since) options.since = since;

  const until = normalizeLogDateFilter(textOf(query.until), 'until');
  if (until === null) throw invalidFilter('until must be a YYYY-MM-DD date or ISO 8601 timestamp');
  if (until) options.until = until;

  if (textOf(query.noMerges) === 'true') options.noMerges = true;
  const cursor = textOf(query.cursor);
  if (cursor !== undefined) {
    parseLogCursor(cursor);
    options.cursor = cursor;
  }
  assertLogFiltersNeedAll(options);
  return options;
};

const hasErrorFields = (value: unknown): value is { message?: unknown; code?: unknown } =>
  value !== null && value !== undefined;
const errorFields = <Value>(value: Value) => (hasErrorFields(value) ? value : undefined);
const messageOf = <Value>(error: Value) => {
  const message = errorFields(error)?.message;
  return isString(message) ? message : undefined;
};

export function registerGitLogRoute(
  app: Pick<Application, 'get'>,
  getGitLibraries: () => Promise<{ getLog: typeof getLog }>,
) {
  app.get('/api/git/log', async (req, res) => {
    const { getLog: readLog } = await getGitLibraries();
    try {
      const directory = req.query.directory;
      if (!directory || !isString(directory)) {
        return res.status(400).json({ error: 'directory parameter is required' });
      }
      res.json(await readLog(directory, parseLogRequest(req.query)));
    } catch (error) {
      if (errorFields(error)?.code === 'revision_not_found') {
        return res.status(404).json({ error: messageOf(error), code: 'revision_not_found' });
      }
      if (errorFields(error)?.code === INVALID_FILTER_CODE) {
        return res.status(400).json({ error: messageOf(error), code: INVALID_FILTER_CODE });
      }
      console.error('Failed to get log:', error);
      res.status(500).json({ error: messageOf(error) || 'Failed to get commit log' });
    }
  });
}
