// Turntable geometry for the Now Playing record, in a 100 × 100 SVG view box. Angles are screen
// degrees (0 = right, 90 = down). The tonearm turns about its pivot and the stylus sits ARM
// units from it, so the stylus's distance from the record centre fixes the arm angle (law of
// cosines). Song progress moves the stylus linearly from the outer groove to the run-out.

export const RECORD = { x: 44, y: 50, r: 42 };
export const LABEL_RADIUS = 17;
export const PIVOT = { x: 91, y: 12 };
export const ARM = 52;
/** Stylus radius at the song's start and end, as fractions of the record radius. */
const START = 0.92;
const END = 0.5;

const toDeg = (rad: number) => (rad * 180) / Math.PI;
const toRad = (deg: number) => (deg * Math.PI) / 180;
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

const CENTRE_DISTANCE = Math.hypot(RECORD.x - PIVOT.x, RECORD.y - PIVOT.y);
/** Direction from the pivot to the record centre. */
const TOWARD_CENTRE = toDeg(Math.atan2(RECORD.y - PIVOT.y, RECORD.x - PIVOT.x));

/** The arm angle that puts the stylus `radius` from the record centre (on the near side). */
export function angleForRadius(radius: number): number {
  const cos = (ARM * ARM + CENTRE_DISTANCE ** 2 - radius * radius) / (2 * ARM * CENTRE_DISTANCE);
  return TOWARD_CENTRE - toDeg(Math.acos(Math.min(1, Math.max(-1, cos))));
}

/** The stylus's distance from the record centre with the arm at `angle`. */
export function radiusForAngle(angle: number): number {
  const turn = toRad(TOWARD_CENTRE - angle);
  return Math.sqrt(Math.max(0, ARM * ARM + CENTRE_DISTANCE ** 2 - 2 * ARM * CENTRE_DISTANCE * Math.cos(turn)));
}

export const START_ANGLE = angleForRadius(START * RECORD.r);
export const END_ANGLE = angleForRadius(END * RECORD.r);
/** The arm parked on its rest, clear of the record. */
export const REST_ANGLE = START_ANGLE - 9;

/** Arm angle `fraction` (0–1) of the way through the song. */
export function armAngle(fraction: number): number {
  return angleForRadius((START + (END - START) * clamp01(fraction)) * RECORD.r);
}

/** The song fraction an arm at `angle` stands for, clamped to the record. */
export function fractionAtAngle(angle: number): number {
  if (angle <= START_ANGLE) return 0;
  if (angle >= END_ANGLE) return 1;
  return clamp01((radiusForAngle(angle) / RECORD.r - START) / (END - START));
}

/** Angle of a view-box point around the pivot. */
export function angleAroundPivot(x: number, y: number): number {
  return toDeg(Math.atan2(y - PIVOT.y, x - PIVOT.x));
}

/** Where the stylus is with the arm at `angle`. */
export function stylusAt(angle: number): { x: number; y: number } {
  return { x: PIVOT.x + ARM * Math.cos(toRad(angle)), y: PIVOT.y + ARM * Math.sin(toRad(angle)) };
}

/** Home greeting for the local hour (0–23). */
export function greetingFor(hour: number): string {
  if (hour >= 5 && hour < 11) return 'Chào buổi sáng';
  if (hour >= 11 && hour < 14) return 'Nghỉ trưa cùng âm nhạc';
  if (hour >= 14 && hour < 18) return 'Buổi chiều nhẹ nhàng';
  if (hour >= 18 && hour < 22) return 'Buổi tối thư giãn';
  return 'Nghe nhạc đêm khuya';
}

/** `color` (rgb(), rgba() or #hex) with the given alpha, for washes built from the cover colour. */
export function withAlpha(color: string, alpha: number): string {
  const rgb = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(color);
  if (rgb) return `rgba(${rgb[1]}, ${rgb[2]}, ${rgb[3]}, ${alpha})`;
  const hex = /^#([0-9a-f]{6})$/i.exec(color);
  if (hex) return `#${hex[1]}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
  return color;
}
