// Turning measurements into evidence rows and one verdict.
//
// Priority: a lossy source outranks everything (an MP3 upsampled to 24/96 is first of all a
// transcode), then fake hi-res, then fake bit depth. The result is a spectral estimate, not
// proof: an encoder with an unusual low-pass can still read as genuine.

import { GENUINE_REACH_HZ, LOSSY_MAX_HZ, MIN_LOUD_FRAMES, WALL_DB, type Measured } from './analyzer';

export type Verdict = 'genuine' | 'suspect' | 'transcoded' | 'fakeHiRes' | 'fakeBitDepth' | 'inconclusive';
export type Confidence = 'low' | 'medium' | 'high';
export type CriterionId =
  | 'cutoff' | 'slope' | 'stability' | 'holes' | 'stereoField' | 'channelSymmetry'
  | 'bitDepth' | 'quietLevel' | 'hiRes';
export type EvidenceStatus = 'pass' | 'warn' | 'fail' | 'info' | 'notMeasured';

export interface Evidence {
  id: CriterionId;
  status: EvidenceStatus;
  value: number | null;
}

/** A top edge moving less than this (interquartile range) across the track is a fixed lid. */
const STABLE_IQR_HZ = 250;
const HOLES_FAIL = 0.2;
const HOLES_WARN = 0.05;
/** Side-channel collapse above 14 kHz typical of joint-stereo encoding. */
const STEREO_FAIL_DB = 20;
const STEREO_WARN_DB = 12;
const CHANNEL_DELTA_WARN_HZ = 1000;
/** A hi-res file whose content stops at or below this was made from a 44.1/48 kHz master. */
const HI_RES_MAX_BASE_HZ = 24_500;
const MIN_SECONDS = 3;
/** Below this the track has too little treble for any spectral judgement. */
const MIN_CUTOFF_HZ = 8000;

export const isWall = (m: Measured) => m.slopeDb !== null && m.slopeDb >= WALL_DB;

export function evaluate(m: Measured): Evidence[] {
  const out: Evidence[] = [];
  const row = (id: CriterionId, status: EvidenceStatus, value: number | null) => out.push({ id, status, value });
  const wall = isWall(m);
  const belowReach = m.cutoffHz !== null && m.cutoffHz < GENUINE_REACH_HZ;

  if (m.cutoffHz === null) row('cutoff', 'notMeasured', null);
  else if (m.cutoffHz >= GENUINE_REACH_HZ) row('cutoff', 'pass', m.cutoffHz);
  else if (m.cutoffHz <= LOSSY_MAX_HZ && wall) row('cutoff', 'fail', m.cutoffHz);
  else row('cutoff', 'warn', m.cutoffHz);

  if (m.cutoffHz === null) row('slope', 'notMeasured', null);
  else row('slope', wall && belowReach ? 'fail' : 'pass', m.slopeDb);

  if (m.stabilityIqrHz === null) row('stability', 'notMeasured', null);
  else row('stability', belowReach && m.stabilityIqrHz < STABLE_IQR_HZ ? 'fail' : 'pass', m.stabilityIqrHz);

  if (m.holeFraction === null) row('holes', 'notMeasured', null);
  else if (belowReach && m.holeFraction > HOLES_FAIL) row('holes', 'fail', m.holeFraction);
  else if (belowReach && m.holeFraction > HOLES_WARN) row('holes', 'warn', m.holeFraction);
  else row('holes', 'pass', m.holeFraction);

  if (m.channels > 1) {
    const s = m.stereoCollapseDb;
    if (s === null) row('stereoField', 'notMeasured', null);
    else row('stereoField', s > STEREO_FAIL_DB ? 'fail' : s > STEREO_WARN_DB ? 'warn' : 'pass', s);
    const d = m.channelDeltaHz;
    if (d === null) row('channelSymmetry', 'notMeasured', null);
    else row('channelSymmetry', d > CHANNEL_DELTA_WARN_HZ ? 'warn' : 'pass', d);
  }

  if (m.declaredBits !== null && m.declaredBits <= 24) {
    const real = m.realBits;
    if (real === null) row('bitDepth', 'notMeasured', null);
    else if (m.declaredBits >= 24 && real <= 16) row('bitDepth', 'fail', real);
    else if (real < m.declaredBits) row('bitDepth', 'warn', real);
    else row('bitDepth', 'pass', real);
  }

  row('quietLevel', m.quietLevelDbfs === null ? 'notMeasured' : 'info', m.quietLevelDbfs);

  if (m.rate >= 88_200) {
    if (m.cutoffHz === null) row('hiRes', 'notMeasured', m.ultrasonicDb);
    else if (m.cutoffHz <= HI_RES_MAX_BASE_HZ) row('hiRes', wall ? 'fail' : 'warn', m.ultrasonicDb);
    else row('hiRes', 'pass', m.ultrasonicDb);
  }
  return out;
}

export function decide(m: Measured, evidence: readonly Evidence[]): { verdict: Verdict; confidence: Confidence } {
  const status = (id: CriterionId) => evidence.find((e) => e.id === id)?.status;
  const failed = (id: CriterionId) => status(id) === 'fail';
  const cutoff = m.cutoffHz;
  if (cutoff === null || m.durationSecs < MIN_SECONDS || m.loudFrames < MIN_LOUD_FRAMES || cutoff < MIN_CUTOFF_HZ) {
    return { verdict: 'inconclusive', confidence: 'low' };
  }
  const wall = isWall(m);
  if (cutoff <= LOSSY_MAX_HZ && wall) {
    const signs = (['stability', 'holes', 'stereoField'] as const).filter(failed).length;
    return signs === 0 ? { verdict: 'suspect', confidence: 'medium' }
      : { verdict: 'transcoded', confidence: signs === 1 ? 'medium' : 'high' };
  }
  if (failed('hiRes')) return { verdict: 'fakeHiRes', confidence: 'high' };
  if (failed('bitDepth')) return { verdict: 'fakeBitDepth', confidence: 'high' };
  if (cutoff < GENUINE_REACH_HZ) {
    // A wall just above lossy territory is usually a 48 → 44.1 kHz resample (still lossless),
    // but an encoder this check cannot fingerprint is not ruled out. Without a wall the music
    // just has little treble; a top edge that moves with it is the sign of a real recording.
    return !wall && status('stability') === 'pass'
      ? { verdict: 'genuine', confidence: 'medium' }
      : { verdict: 'suspect', confidence: 'low' };
  }
  const doubts = evidence.some((e) => e.status === 'warn' || e.status === 'fail');
  return { verdict: 'genuine', confidence: doubts ? 'medium' : 'high' };
}
