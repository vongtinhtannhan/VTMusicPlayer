// Tìm kiếm không phân biệt hoa/thường và hỗ trợ tiếng Việt không dấu.
// Module thuần (không import) để có thể kiểm thử độc lập.

/** Chữ thường, NFC, chưa bỏ dấu (dùng khi người dùng gõ có dấu). */
export function foldCase(value: string): string {
  return (value || '').normalize('NFC').toLowerCase();
}

/** Bỏ toàn bộ dấu thanh / dấu mũ, đ → d. "Đặng Hà" → "dang ha". */
export function stripDiacritics(value: string): string {
  return (value || '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[đĐ]/g, 'd')
    .toLowerCase();
}

export interface SearchKey {
  /** Có dấu, chữ thường. */
  accented: string;
  /** Không dấu, chữ thường. */
  plain: string;
}

export function buildSearchKey(...fields: Array<string | undefined | null>): SearchKey {
  const joined = fields.filter(Boolean).join('\u0000');
  return { accented: foldCase(joined), plain: stripDiacritics(joined) };
}

export interface SearchRow {
  id: string;
  fields: readonly (string | undefined | null)[];
  key: SearchKey;
  sortTitle: string;
  bucket: string;
}

/** Incremental, bounded by the current library. Fields start with the display title. */
export function createSearchIndex<T extends { id: string }>(fieldsFor: (item: T) => Array<string | undefined | null>) {
  interface Entry { item: T; row: SearchRow }
  let entries = new Map<string, Entry>();
  let previous: readonly SearchRow[] = [];
  let previousItems: readonly T[] | undefined;

  function entryFor(item: T): Entry {
    const known = entries.get(item.id);
    if (known?.item === item) return known;
    const fields = fieldsFor(item);
    if (known && fields.length === known.row.fields.length && fields.every((value, i) => value === known.row.fields[i])) {
      return { item, row: known.row };
    }
    const title = fields[0] || '';
    return { item, row: { id: item.id, fields, key: buildSearchKey(...fields), sortTitle: sortableTitle(title), bucket: alphaBucket(title) } };
  }

  return {
    /** Index some items ahead of time, so a later `update` has little left to do. */
    warm(items: readonly T[]): void {
      for (const item of items) entries.set(item.id, entryFor(item));
    },
    update(items: readonly T[]): readonly SearchRow[] {
      if (items === previousItems) return previous;
      const next = new Map<string, Entry>();
      const rows = items.map((item) => {
        const entry = entryFor(item);
        next.set(item.id, entry);
        return entry.row;
      });
      entries = next;
      previousItems = items;
      if (rows.length !== previous.length || rows.some((row, i) => row !== previous[i])) previous = rows;
      return previous;
    },
  };
}

export interface ParsedQuery {
  tokens: Array<{ text: string; hasDiacritics: boolean }>;
}

/** Tách từ khóa theo khoảng trắng; từ nào người dùng gõ có dấu thì khớp đúng dấu. */
export function parseQuery(query: string): ParsedQuery {
  const tokens = foldCase(query)
    .split(/\s+/)
    .filter(Boolean)
    .map((text) => {
      const plain = stripDiacritics(text);
      return plain === text
        ? { text, hasDiacritics: false }
        : { text, hasDiacritics: true };
    });
  return { tokens };
}

/**
 * Mọi từ khóa phải xuất hiện (AND). Từ không dấu khớp cả chữ có dấu lẫn không dấu;
 * từ có dấu chỉ khớp đúng chữ có dấu đó.
 */
export function matchesQuery(key: SearchKey, parsed: ParsedQuery): boolean {
  for (const token of parsed.tokens) {
    if (token.hasDiacritics) {
      if (!key.accented.includes(token.text)) return false;
    } else if (!key.plain.includes(token.text)) {
      return false;
    }
  }
  return true;
}

/** Bỏ ký tự đầu không phải chữ/số (ngoặc, dấu nháy...) để sắp xếp và nhóm nhất quán. */
export function sortableTitle(value: string): string {
  return (value || '').trim().replace(/^[^\p{L}\p{N}]+/u, '');
}

/** Chữ cái đầu để nhóm A–Z: Ă/Â → A, Đ → D; số và ký tự khác → '#'. */
export function alphaBucket(value: string): string {
  const first = stripDiacritics(sortableTitle(value)).charAt(0);
  return first >= 'a' && first <= 'z' ? first.toUpperCase() : '#';
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator('vi', { sensitivity: 'base', numeric: true }) : null;

/** So sánh theo thứ tự bảng chữ cái tiếng Việt. */
export function compareVi(a: string, b: string): number {
  return collator ? collator.compare(a, b) : a.localeCompare(b);
}
