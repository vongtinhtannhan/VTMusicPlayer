/**
 * Bộ đọc cue sheet (.cue). Mô-đun thuần, chưa nối vào luồng nhập/phát:
 * phát từng track trong một tệp FLAC liền cần hỗ trợ đoạn (start/end) ở trình phát.
 */
export interface CueTrack {
  number: number;
  title: string;
  performer: string;
  /** Giây tính từ đầu tệp (INDEX 01). */
  start: number;
  /** Giây kết thúc = bắt đầu của track kế tiếp; null với track cuối (tới hết tệp). */
  end: number | null;
}

export interface CueSheet {
  title: string;
  performer: string;
  file: string;
  tracks: CueTrack[];
}

const unquote = (value: string): string => {
  const v = value.trim();
  const m = /^"(.*)"$/.exec(v);
  return (m ? m[1] : v).trim();
};

/** mm:ss:ff, 75 frame = 1 giây. */
export function parseCueTime(text: string): number | null {
  const m = /^(\d+):([0-5]?\d):(\d{1,2})$/.exec(text.trim());
  if (!m) return null;
  const frames = Number(m[3]);
  if (frames >= 75) return null;
  return Number(m[1]) * 60 + Number(m[2]) + frames / 75;
}

export function parseCue(text: string): CueSheet {
  const sheet: CueSheet = { title: '', performer: '', file: '', tracks: [] };
  let current: CueTrack | null = null;
  const done: CueTrack[] = [];
  for (const raw of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const space = line.search(/\s/);
    const command = (space < 0 ? line : line.slice(0, space)).toUpperCase();
    const rest = space < 0 ? '' : line.slice(space + 1);
    switch (command) {
      case 'FILE': {
        if (!sheet.file) {
          const quoted = /^"([^"]*)"/.exec(rest.trim());
          sheet.file = quoted ? quoted[1] : rest.trim().split(/\s+/)[0] ?? '';
        }
        break;
      }
      case 'TITLE':
        if (current) current.title = unquote(rest); else sheet.title = unquote(rest);
        break;
      case 'PERFORMER':
        if (current) current.performer = unquote(rest); else sheet.performer = unquote(rest);
        break;
      case 'TRACK': {
        const m = /^(\d+)\s+AUDIO/i.exec(rest.trim());
        current = m ? { number: Number(m[1]), title: '', performer: '', start: NaN, end: null } : null;
        if (current) done.push(current);
        break;
      }
      case 'INDEX': {
        const m = /^(\d+)\s+(\S+)/.exec(rest.trim());
        if (current && m && Number(m[1]) === 1) {
          const time = parseCueTime(m[2]);
          if (time !== null) current.start = time;
        }
        break;
      }
      default: break;
    }
  }
  const tracks = done.filter((track) => Number.isFinite(track.start)).sort((a, b) => a.start - b.start);
  tracks.forEach((track, i) => {
    track.end = tracks[i + 1]?.start ?? null;
    if (!track.performer) track.performer = sheet.performer;
    if (!track.title) track.title = `Track ${String(track.number).padStart(2, '0')}`;
  });
  sheet.tracks = tracks;
  return sheet;
}
