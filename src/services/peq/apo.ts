// Equalizer APO parametric text — the `ParametricEQ.txt` AutoEQ publishes per headphone:
//
//   Preamp: -6.2 dB
//   Filter 1: ON LSC Fc 105 Hz Gain 4.6 dB Q 0.70
//   Filter 2: ON PK Fc 1850 Hz Gain -3.1 dB Q 1.41
//
// Import reads the filters it can reproduce and reports everything else in `warnings`;
// export writes the same format back, so importing an export gives the same EQ.

import { PEQ_LIMITS, hasGain, sanitizeBand, type PeqBand, type PeqFilterType } from './biquad';

export interface ApoImport {
  preamp: number;
  bands: PeqBand[];
  warnings: string[];
}

export class ApoParseError extends Error {}

const TYPE_CODES: Record<string, PeqFilterType> = {
  PK: 'peak', PEQ: 'peak', MODAL: 'peak',
  LSC: 'lowshelf', LS: 'lowshelf', LSQ: 'lowshelf',
  HSC: 'highshelf', HS: 'highshelf', HSQ: 'highshelf',
  LP: 'lowpass', LPQ: 'lowpass',
  HP: 'highpass', HPQ: 'highpass',
  BP: 'bandpass',
  NO: 'notch',
};

const EXPORT_CODES: Record<PeqFilterType, string> = {
  peak: 'PK', lowshelf: 'LSC', highshelf: 'HSC', lowpass: 'LPQ', highpass: 'HPQ', bandpass: 'BP', notch: 'NO',
};

const DEFAULT_Q = 0.707;
const NUMBER = '([-+]?(?:\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?)';
const read = (text: string, pattern: string) => {
  const match = new RegExp(pattern, 'i').exec(text);
  return match ? Number(match[1]) : undefined;
};

/** Q for a bandwidth in octaves (RBJ cookbook). */
export const bandwidthToQ = (octaves: number) => Math.sqrt(2 ** octaves) / (2 ** octaves - 1);

export function parseApo(text: string): ApoImport {
  const bands: PeqBand[] = [];
  const warnings: string[] = [];
  const ignored = new Set<string>();
  const clamped: string[] = [];
  let preamp = 0;
  let sawPreamp = false;
  let sawFilter = false;

  for (const [index, raw] of text.replace(/^﻿/, '').split(/\r?\n/).entries()) {
    const line = raw.replace(/#.*/, '').trim();
    if (!line) continue;
    const lineNo = index + 1;

    const preampMatch = new RegExp(`^Preamp\\s*:\\s*${NUMBER}\\s*dB`, 'i').exec(line);
    if (preampMatch) {
      // APO applies every Preamp line, so they add up.
      preamp += Number(preampMatch[1]);
      sawPreamp = true;
      continue;
    }

    const filterMatch = /^Filter\s*\d*\s*:\s*(ON|OFF)\s+(\S+)(.*)$/i.exec(line);
    if (!filterMatch) {
      const stage = line.split(':')[0].trim();
      ignored.add(stage.length > 0 && stage.length <= 24 ? stage : `dòng ${lineNo}`);
      continue;
    }
    sawFilter = true;
    const [, state, code, rest] = filterMatch;
    if (state.toUpperCase() === 'OFF') continue;
    const type = TYPE_CODES[code.toUpperCase()];
    if (!type) {
      warnings.push(`Dòng ${lineNo}: bộ lọc "${code}" không được hỗ trợ, đã bỏ qua.`);
      continue;
    }
    if (bands.length >= PEQ_LIMITS.maxBands) {
      warnings.push(`Chỉ dùng ${PEQ_LIMITS.maxBands} bộ lọc đầu tiên; phần còn lại bị bỏ qua.`);
      break;
    }
    const fc = read(rest, `\\bFc\\s+${NUMBER}`);
    if (fc === undefined) {
      warnings.push(`Dòng ${lineNo}: thiếu tần số Fc, đã bỏ qua.`);
      continue;
    }
    const gain = read(rest, `\\bGain\\s+${NUMBER}`) ?? 0;
    const bw = read(rest, `\\bBW\\s+Oct\\s+${NUMBER}`);
    let q = read(rest, `\\bQ\\s+${NUMBER}`);
    if (q === undefined && bw !== undefined && bw > 0) q = bandwidthToQ(bw);
    if (/^\s*\d+\s*dB\b/i.test(rest)) {
      // "LS 6dB" / "HS 12dB": fixed-slope shelves, approximated by a Q 0.707 cookbook shelf.
      warnings.push(`Dòng ${lineNo}: shelf độ dốc cố định được xấp xỉ bằng Q 0.707.`);
    }
    if (q === undefined) {
      if (type === 'peak' || type === 'bandpass' || type === 'notch') {
        warnings.push(`Dòng ${lineNo}: thiếu Q, đã bỏ qua.`);
        continue;
      }
      q = DEFAULT_Q;
    }
    const band = sanitizeBand({ enabled: true, type, freq: fc, gain, q });
    if (band.freq !== fc || band.q !== q || (hasGain(type) && band.gain !== gain)) clamped.push(`dòng ${lineNo}`);
    bands.push(band);
  }

  if (!sawFilter && !sawPreamp) {
    throw new ApoParseError('Đây không phải file EQ tham số của Equalizer APO (không có dòng Preamp hay Filter).');
  }
  if (!sawFilter) throw new ApoParseError('File chỉ có Preamp, không có bộ lọc nào.');

  const safePreamp = Math.max(PEQ_LIMITS.preamp[0], Math.min(PEQ_LIMITS.preamp[1], preamp));
  if (safePreamp !== preamp) clamped.push('Preamp');
  if (ignored.size > 0) warnings.unshift(`Bỏ qua các dòng dành cho tầng khác của APO: ${[...ignored].join(', ')}.`);
  if (clamped.length > 0) warnings.push(`Giá trị vượt giới hạn đã được giới hạn lại (${clamped.join(', ')}).`);
  return { preamp: safePreamp, bands, warnings };
}

const fmt = (value: number, digits: number) => String(Number(value.toFixed(digits)));

export function exportApo(preamp: number, bands: readonly PeqBand[]): string {
  const lines = [`Preamp: ${fmt(preamp, 2)} dB`];
  bands.forEach((band, index) => {
    const parts = [`Filter ${index + 1}: ${band.enabled ? 'ON' : 'OFF'} ${EXPORT_CODES[band.type]} Fc ${fmt(band.freq, 1)} Hz`];
    if (hasGain(band.type)) parts.push(`Gain ${fmt(band.gain, 2)} dB`);
    parts.push(`Q ${fmt(band.q, 3)}`);
    lines.push(parts.join(' '));
  });
  return lines.join('\r\n') + '\r\n';
}

/** Preset name from a file name: "Sennheiser HD 600 ParametricEQ.txt" → "Sennheiser HD 600". */
export function presetNameFromFile(fileName: string): string {
  const base = fileName.replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/\s*ParametricEQ$/i, '').trim();
  return base || 'EQ nhập';
}
