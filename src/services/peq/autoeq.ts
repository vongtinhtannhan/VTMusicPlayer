// AutoEQ headphone corrections (github.com/jaakkopasanen/AutoEq): the results index is
// downloaded once and kept for a week (an older copy is used while offline), the search runs
// locally, and only the correction the user picks is fetched.

export const AUTOEQ_RESULTS = 'https://raw.githubusercontent.com/jaakkopasanen/AutoEq/master/results';
const INDEX_MAX_AGE_MS = 7 * 24 * 3600 * 1000;
const MAX_INDEX_BYTES = 16 * 1024 * 1024;
const MAX_EQ_BYTES = 256 * 1024;

/** One AutoEQ result: a headphone as one source measured it. */
export interface AutoEqEntry {
  name: string;
  source: string;
  rig?: string;
  /** Percent-encoded folder under results/, without the leading "./". */
  path: string;
}

/**
 * Lines read `- [Sennheiser HD 600](./oratory1990/over-ear/Sennheiser%20HD%20600) by oratory1990`,
 * with ` on <rig>` when the source measured on several rigs. The link may hold parentheses,
 * so the path ends at the last `) by `.
 */
export function parseIndex(text: string): AutoEqEntry[] {
  const entries: AutoEqEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line.startsWith('- [')) continue;
    const rest = line.slice(3);
    const split = rest.indexOf('](./');
    if (split < 0) continue;
    const name = rest.slice(0, split).trim();
    const tail = rest.slice(split + 4);
    const by = tail.lastIndexOf(') by ');
    if (by < 0) continue;
    const path = tail.slice(0, by);
    const credit = tail.slice(by + 5);
    const on = credit.indexOf(' on ');
    const source = (on >= 0 ? credit.slice(0, on) : credit).trim();
    const rig = on >= 0 ? credit.slice(on + 4).trim() : undefined;
    if (!name || !path) continue;
    entries.push(rig ? { name, source, rig, path } : { name, source, path });
  }
  return entries;
}

/** URL of the entry's ParametricEQ.txt, or null for a path that could leave results/. */
export function parametricEqUrl(entry: AutoEqEntry, results = AUTOEQ_RESULTS): string | null {
  const segments = entry.path.split('/');
  const safe = entry.path.length > 0 && !/[?#\\]/.test(entry.path) &&
    segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..' &&
      !/%2f|%5c|%2e%2e/i.test(segment));
  if (!safe) return null;
  const folder = segments[segments.length - 1];
  return `${results}/${entry.path}/${folder}%20ParametricEQ.txt`;
}

/** Letters and digits only: "HD 600", "HD-600" and "hd600" read the same. */
const compact = (value: string) => value.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** AutoEQ's own recommendation order for sources. */
const sourceRank = (source: string) => source === 'oratory1990' ? 0 : source === 'crinacle' ? 1 : 2;

/**
 * Entries whose name (or source) holds every word of the query, best first: an exact name, then
 * names starting or ending with it, then names with a word starting with its first word;
 * within each, oratory1990 and crinacle first, then shorter names.
 */
export function searchIndex(entries: readonly AutoEqEntry[], query: string, limit = 30): AutoEqEntry[] {
  const words = query.split(/\s+/).map(compact).filter(Boolean);
  if (words.length === 0) return [];
  const whole = words.join('');
  const found: { rank: number; entry: AutoEqEntry }[] = [];
  for (const entry of entries) {
    const name = compact(entry.name);
    const haystack = `${name} ${compact(entry.source)}`;
    if (!haystack.includes(whole) && !words.every((word) => haystack.includes(word))) continue;
    const rank = name === whole ? 0
      : name.startsWith(whole) || name.endsWith(whole) ? 1
        : entry.name.split(/[^\p{L}\p{N}]+/u).some((word) => compact(word).startsWith(words[0])) ? 2
          : 3;
    found.push({ rank, entry });
  }
  found.sort((x, y) => x.rank - y.rank ||
    sourceRank(x.entry.source) - sourceRank(y.entry.source) ||
    x.entry.name.length - y.entry.name.length ||
    x.entry.name.localeCompare(y.entry.name) ||
    x.entry.source.localeCompare(y.entry.source));
  return found.slice(0, limit).map(({ entry }) => entry);
}

export interface IndexCache {
  load(): Promise<{ text: string; fetchedAt: number } | undefined>;
  save(value: { text: string; fetchedAt: number }): Promise<void>;
}

async function fetchText(url: string, maxBytes: number, fetcher: typeof fetch): Promise<string> {
  const response = await fetcher(url, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer' });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const length = Number(response.headers.get('content-length') || 0);
  if (length > maxBytes) throw new Error('Tệp quá lớn');
  const text = await response.text();
  if (text.length > maxBytes) throw new Error('Tệp quá lớn');
  return text;
}

export class AutoEqClient {
  private index: AutoEqEntry[] | null = null;
  private loading: Promise<AutoEqEntry[]> | null = null;

  constructor(private readonly cache: IndexCache, private readonly fetcher: typeof fetch = (...args) => fetch(...args),
    private readonly now: () => number = Date.now) {}

  /** The index: in memory, else a fresh cached copy, else downloaded, else a stale copy. */
  getIndex(): Promise<AutoEqEntry[]> {
    if (this.index) return Promise.resolve(this.index);
    this.loading ??= this.loadIndex().then((entries) => {
      this.index = entries;
      return entries;
    }).finally(() => { this.loading = null; });
    return this.loading;
  }

  private async loadIndex(): Promise<AutoEqEntry[]> {
    const cached = await this.cache.load().catch(() => undefined);
    if (cached && this.now() - cached.fetchedAt < INDEX_MAX_AGE_MS) return parseIndex(cached.text);
    try {
      const text = await fetchText(`${AUTOEQ_RESULTS}/INDEX.md`, MAX_INDEX_BYTES, this.fetcher);
      const entries = parseIndex(text);
      if (entries.length === 0) throw new Error('Danh sách AutoEQ trống');
      await this.cache.save({ text, fetchedAt: this.now() }).catch(() => {});
      return entries;
    } catch (error) {
      if (cached) return parseIndex(cached.text);
      throw new Error(`Không tải được danh sách AutoEQ (cần Internet lần đầu): ${error instanceof Error ? error.message : error}`);
    }
  }

  async search(query: string, limit = 30): Promise<AutoEqEntry[]> {
    return searchIndex(await this.getIndex(), query, limit);
  }

  async parametricEq(entry: AutoEqEntry): Promise<string> {
    const url = parametricEqUrl(entry);
    if (!url) throw new Error('Đường dẫn AutoEQ không hợp lệ');
    return fetchText(url, MAX_EQ_BYTES, this.fetcher);
  }
}
