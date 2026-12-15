import type { Track } from '../types';
import { resolveTrackCoverUrl } from '../utils/trackMedia';
import { formatTime } from '../utils/format';

export interface AlbumShareInfo {
  album: string;
  /** null = nhiều nghệ sĩ. */
  artist: string | null;
  year?: number | string;
  tracks: Track[];
  coverTrack?: Track;
}

const WIDTH = 1080;
const PAD = 72;
const COVER = 420;
const ROW_H = 46;
const MAX_TRACKS = 40;
const FONT = '"Segoe UI", "Inter", "Helvetica Neue", Arial, sans-serif';

async function loadCover(track?: Track): Promise<ImageBitmap | HTMLImageElement | null> {
  if (!track) return null;
  const url = await resolveTrackCoverUrl(track, 600).catch(() => '');
  if (!url) return null;
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    return await createImageBitmap(await res.blob());
  } catch {
    // Một số nguồn không cho fetch; thử nạp trực tiếp (có thể làm canvas "tainted").
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = url;
    });
  }
}

function fit(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return `${text.slice(0, lo).trimEnd()}…`;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (let i = 0; i < words.length; i++) {
    const test = line ? `${line} ${words[i]}` : words[i];
    if (ctx.measureText(test).width <= maxWidth || !line) {
      line = test;
    } else {
      lines.push(line);
      line = words[i];
    }
    if (lines.length === maxLines) break;
  }
  if (lines.length < maxLines && line) lines.push(line);
  if (lines.length === maxLines) {
    const used = lines.join(' ').length;
    const full = words.join(' ');
    if (used < full.length) lines[maxLines - 1] = fit(ctx, `${lines[maxLines - 1]} …`.replace(/ …$/, '…'), maxWidth);
  }
  return lines.map((l) => fit(ctx, l, maxWidth));
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Vẽ ảnh chia sẻ album: ảnh bìa, thông tin album và danh sách bài hát. */
export async function renderAlbumShareImage(info: AlbumShareInfo): Promise<Blob> {
  const cover = await loadCover(info.coverTrack);
  const shown = info.tracks.slice(0, MAX_TRACKS);
  const hidden = info.tracks.length - shown.length;
  const columns = shown.length > 12 ? 2 : 1;
  const perColumn = Math.ceil(shown.length / columns);
  const listTop = PAD + COVER + 64;
  const listHeight = perColumn * ROW_H + (hidden > 0 ? 40 : 0);
  const height = listTop + 40 + listHeight + 96;

  const scale = 1;
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Trình duyệt không hỗ trợ canvas.');

  // Nền: ảnh bìa mờ + lớp phủ tối.
  ctx.fillStyle = '#09090b';
  ctx.fillRect(0, 0, WIDTH, height);
  if (cover) {
    ctx.save();
    ctx.filter = 'blur(70px) saturate(1.3)';
    ctx.globalAlpha = 0.55;
    const side = Math.max(WIDTH, height);
    ctx.drawImage(cover, (WIDTH - side) / 2, (height - side) / 2, side, side);
    ctx.restore();
  } else {
    const g = ctx.createLinearGradient(0, 0, WIDTH, height);
    g.addColorStop(0, '#4c1d3a');
    g.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, WIDTH, height);
  }
  const shade = ctx.createLinearGradient(0, 0, 0, height);
  shade.addColorStop(0, 'rgba(9,9,11,0.35)');
  shade.addColorStop(1, 'rgba(9,9,11,0.88)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, WIDTH, height);

  // Ảnh bìa.
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.55)';
  ctx.shadowBlur = 40;
  ctx.shadowOffsetY = 16;
  roundRect(ctx, PAD, PAD, COVER, COVER, 28);
  ctx.fillStyle = '#27272a';
  ctx.fill();
  ctx.restore();
  ctx.save();
  roundRect(ctx, PAD, PAD, COVER, COVER, 28);
  ctx.clip();
  if (cover) {
    ctx.drawImage(cover, PAD, PAD, COVER, COVER);
  } else {
    const g = ctx.createLinearGradient(PAD, PAD, PAD + COVER, PAD + COVER);
    g.addColorStop(0, '#3f3f46');
    g.addColorStop(1, '#18181b');
    ctx.fillStyle = g;
    ctx.fillRect(PAD, PAD, COVER, COVER);
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.font = `700 160px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('♪', PAD + COVER / 2, PAD + COVER / 2);
  }
  ctx.restore();

  // Thông tin album.
  const textX = PAD + COVER + 52;
  const textW = WIDTH - PAD - textX;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  ctx.fillStyle = '#fb7185';
  ctx.font = `700 22px ${FONT}`;
  ctx.fillText('ALBUM', textX, PAD + 44);

  ctx.fillStyle = '#ffffff';
  ctx.font = `800 54px ${FONT}`;
  const titleLines = wrap(ctx, info.album, textW, 3);
  let y = PAD + 110;
  for (const line of titleLines) {
    ctx.fillText(line, textX, y);
    y += 62;
  }

  ctx.fillStyle = 'rgba(255,255,255,0.88)';
  ctx.font = `600 30px ${FONT}`;
  ctx.fillText(fit(ctx, info.artist ?? 'Nhiều nghệ sĩ', textW), textX, y + 6);

  const total = info.tracks.reduce((sum, t) => sum + (t.duration || 0), 0);
  const minutes = Math.round(total / 60);
  const meta = [
    info.year ? String(info.year) : '',
    `${info.tracks.length} bài hát`,
    minutes >= 60 ? `${Math.floor(minutes / 60)} giờ ${minutes % 60} phút` : `${minutes} phút`,
  ].filter(Boolean).join('  •  ');
  ctx.fillStyle = 'rgba(255,255,255,0.6)';
  ctx.font = `500 24px ${FONT}`;
  ctx.fillText(fit(ctx, meta, textW), textX, y + 52);

  // Danh sách bài hát.
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(PAD, listTop - 28, WIDTH - PAD * 2, 2);
  const gap = 48;
  const colW = (WIDTH - PAD * 2 - gap * (columns - 1)) / columns;
  shown.forEach((track, i) => {
    const col = Math.floor(i / perColumn);
    const row = i % perColumn;
    const x = PAD + col * (colW + gap);
    const baseline = listTop + 20 + row * ROW_H;
    const number = track.trackNumber || i + 1;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.font = `500 22px ${FONT}`;
    ctx.fillText(String(number), x + 34, baseline);

    const time = formatTime(track.duration);
    ctx.textAlign = 'right';
    ctx.fillText(time, x + colW, baseline);
    const timeW = ctx.measureText(time).width;

    ctx.textAlign = 'left';
    ctx.fillStyle = '#ffffff';
    ctx.font = `500 24px ${FONT}`;
    ctx.fillText(fit(ctx, track.title, colW - 56 - timeW - 16), x + 56, baseline);
  });
  if (hidden > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(255,255,255,0.5)';
    ctx.font = `italic 500 22px ${FONT}`;
    ctx.fillText(`… và ${hidden} bài hát khác`, PAD + 56, listTop + 20 + perColumn * ROW_H + 8);
  }

  // Chân ảnh.
  ctx.textAlign = 'left';
  ctx.fillStyle = 'rgba(255,255,255,0.4)';
  ctx.font = `600 20px ${FONT}`;
  ctx.fillText('♪  VT Music Player Pro', PAD, height - 48);

  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Không tạo được ảnh.'))), 'image/png');
    } catch {
      reject(new Error('Không thể xuất ảnh bìa từ nguồn này (bị chặn bảo mật).'));
    }
  });
}
