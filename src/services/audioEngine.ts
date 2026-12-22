import type { ExclusiveAudioEvent, ExclusiveAudioResult, Track } from '../types';
import { useAudioOutputStore } from '../stores/useAudioOutputStore';
import { equalPowerCurves } from '../utils/crossfade';
import { EXCLUSIVE_FILE_PATTERN } from '../utils/audioRoute';
import { bandCoefficients, type PeqBand } from './peq/biquad';
import { SwitchableBranch } from './dspBranch';

// Rebuilt parametric-EQ chains cross-fade over this long, so edits never click.
const PEQ_SWAP_SECONDS = 0.03;

interface PeqChain {
  first: AudioNode;
  nodes: AudioNode[];
  out: GainNode;
}

export const EQ_FREQUENCIES = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

// Handlers the player store assigns as properties; they follow the active deck.
const DECK_HANDLERS = [
  'ontimeupdate', 'onloadedmetadata', 'onplay', 'onplaying', 'onwaiting', 'onpause', 'onended', 'onerror',
] as const;

const CROSSFADE_CURVES = equalPowerCurves();

// A preloaded deck needs about this long from play() to its first sample; start it that much early.
const START_LATENCY_SECONDS = 0.02;

const LIMITER_THRESHOLD_DB = -1;
const LIMITER_RATIO = 20;
// Chromium's DynamicsCompressor adds automatic make-up gain: (1 / gain at 0 dBFS) ^ 0.6.
// Undo it so signals below the threshold pass at unity.
const LIMITER_MAKEUP_UNDO = (() => {
  const threshold = 10 ** (LIMITER_THRESHOLD_DB / 20);
  const fullScaleGain = threshold * (1 / threshold) ** (1 / LIMITER_RATIO);
  return fullScaleGain ** 0.6;
})();

function createDeck(): HTMLAudioElement {
  const deck = new Audio();
  deck.preload = 'auto';
  deck.crossOrigin = 'anonymous';
  return deck;
}

interface OutgoingDeck {
  audio: HTMLAudioElement;
  gain: GainNode;
  timer: number | null;
  onEnded: () => void;
}

class AudioEngine {
  // Two decks for a real crossfade: `audio` is always the active one (the one the
  // store's handlers and controls talk to); the other one only plays a fading tail.
  private decks: [HTMLAudioElement, HTMLAudioElement];
  private audio: HTMLAudioElement;
  private deckGains = new Map<HTMLAudioElement, GainNode>();
  // Volume levelling (ReplayGain / R128) per deck: each deck plays its own track.
  private levelGains = new Map<HTMLAudioElement, GainNode>();
  private levelDb = new Map<HTMLAudioElement, number>();
  private outgoing: OutgoingDeck | null = null;
  /** Source loaded ahead of time on the idle deck (gapless), until load() uses or replaces it. */
  private preloadedSrc = '';
  private audioCtx: AudioContext | null = null;
  private analyser: AnalyserNode | null = null;
  // Finer analyser for the ambient visualizer (512 bins); the 64-bin one above feeds the small meters.
  private analyserHd: AnalyserNode | null = null;
  private hdData = new Uint8Array(512);
  private frequencyData = new Uint8Array(64);
  // Same length as the analyser output (fftSize 128 → 64 bins).
  private readonly emptySpectrum = new Uint8Array(64);
  private filters: BiquadFilterNode[] = [];
  // Parametric EQ (after the 10-band graphic EQ): preamp + RBJ biquads as IIR filters.
  private peqIn: GainNode | null = null;
  private peqOut: GainNode | null = null;
  private peqChain: PeqChain | null = null;
  private peqState: { enabled: boolean; preampDb: number; bands: PeqBand[] } = { enabled: false, preampDb: 0, bands: [] };
  private isAudioCtxConnected = false;
  // Stages that leave the graph while off (or flat), so they cost no CPU.
  private eqBranch: SwitchableBranch | null = null;
  private tubeBranch: SwitchableBranch | null = null;
  private spatialBranch: SwitchableBranch | null = null;
  private limiterBranch: SwitchableBranch | null = null;
  private isEqEnabled = true;
  private currentGains: number[] = new Array(EQ_FREQUENCIES.length).fill(0);
  private fadeInterval: number | null = null;
  private fadeResolve: ((completed: boolean) => void) | null = null;
  private exclusive: { id: string; ready: boolean; position: number; duration: number } | null = null;
  private interruptedPosition: number | null = null;
  private unsubscribeExclusive?: () => void;

  // Audiophile DSP Nodes
  // 1. Tube Amp Warmth
  private tubeShaper: WaveShaperNode | null = null;
  private tubeDryGain: GainNode | null = null;
  private tubeWetGain: GainNode | null = null;
  private isTubeEnabled = false;
  private tubeDrive = 35;

  // 2. 3D Spatial Audio (mid/side stereo widener)
  // outL = same·L + cross·R, outR = same·R + cross·L
  private spatialSameGains: GainNode[] = [];
  private spatialCrossGains: GainNode[] = [];
  private isSpatialEnabled = false;
  private spatialWidth = 50;

  // 3. Loudness Normalization (Dynamics Compressor)
  private compressor: DynamicsCompressorNode | null = null;
  private compWetGain: GainNode | null = null;
  private compBypassGain: GainNode | null = null;
  private isLoudnessEnabled = true;

  constructor() {
    this.decks = [createDeck(), createDeck()];
    this.audio = this.decks[0];
  }

  /** True while a crossfade tail of the previous track is still sounding. */
  public isCrossfading(): boolean {
    return this.outgoing !== null;
  }

  /** A crossfade needs the Web Audio graph (per-deck gains) and shared-mode output. */
  public canCrossfade(): boolean {
    return this.isAudioCtxConnected && this.deckGains.size === 2 && !this.exclusive &&
      !this.outgoing && this.audioCtx?.state === 'running' && !this.audio.paused;
  }

  /**
   * Hand the playing track over to the other deck so it keeps sounding while the next track
   * loads into the (now active) idle deck. Returns the outgoing deck's source so its URL can be
   * kept alive. Call `runCrossfade()` once the incoming track has started, or
   * `stopOutgoing()` if it fails.
   */
  public beginCrossfade(): string {
    this.stopOutgoing();
    const old = this.audio;
    const next = this.idleDeck();
    const oldGain = this.deckGains.get(old);
    const nextGain = this.deckGains.get(next);
    if (!oldGain || !nextGain || !this.audioCtx) return '';

    this.cancelFade();
    const handlers = next as unknown as Record<string, unknown>;
    const previous = old as unknown as Record<string, unknown>;
    for (const name of DECK_HANDLERS) {
      handlers[name] = previous[name];
      previous[name] = null;
    }
    next.volume = old.volume;
    next.preservesPitch = old.preservesPitch;
    const now = this.audioCtx.currentTime;
    nextGain.gain.cancelScheduledValues(now);
    nextGain.gain.setValueAtTime(0, now);

    const outgoing: OutgoingDeck = { audio: old, gain: oldGain, timer: null, onEnded: () => {} };
    outgoing.onEnded = () => { if (this.outgoing === outgoing) this.stopOutgoing(); };
    old.addEventListener('ended', outgoing.onEnded);
    this.outgoing = outgoing;
    this.audio = next;
    return old.getAttribute('src') || '';
  }

  private idleDeck(): HTMLAudioElement {
    return this.decks[0] === this.audio ? this.decks[1] : this.decks[0];
  }

  /** Buffer `src` on the idle deck so a gapless join can start it at once. */
  public preload(src: string): void {
    if (!src || this.outgoing || this.exclusive || this.preloadedSrc === src) return;
    this.setSource(this.idleDeck(), src);
    this.preloadedSrc = src;
  }

  /** Drop a preloaded source that will not be played. */
  public discardPreload(): void {
    if (!this.preloadedSrc) return;
    this.preloadedSrc = '';
    if (this.outgoing) return;
    const deck = this.idleDeck();
    deck.removeAttribute('src');
    deck.load();
  }

  /**
   * Gapless join, after beginCrossfade(): let the old deck play out at full level and resolve when
   * it is about to end, so the caller starts the active deck right there. No fade, nothing cut.
   */
  public async waitForTail(): Promise<void> {
    this.resetDeckGain(this.audio);
    const outgoing = this.outgoing;
    if (!outgoing) return;
    const tail = outgoing.audio;
    const left = Number.isFinite(tail.duration)
      ? (tail.duration - tail.currentTime) / (tail.playbackRate || 1)
      : 0;
    // The tail unloads itself on 'ended'; this only catches one that stalls.
    outgoing.timer = window.setTimeout(() => {
      if (this.outgoing === outgoing) this.stopOutgoing();
    }, left * 1000 + 1000);
    const wait = left - START_LATENCY_SECONDS;
    if (wait > 0) await new Promise<void>((resolve) => { window.setTimeout(resolve, wait * 1000); });
  }

  /** Start the equal-power ramps: the tail fades out while the active deck fades in. */
  public runCrossfade(seconds: number): void {
    const outgoing = this.outgoing;
    const inGain = this.deckGains.get(this.audio);
    if (!this.audioCtx || !inGain) return;
    if (!outgoing) {
      this.resetDeckGain(this.audio);
      return;
    }
    const tail = outgoing.audio;
    const left = Number.isFinite(tail.duration)
      ? (tail.duration - tail.currentTime) / (tail.playbackRate || 1)
      : seconds;
    // Never fade longer than the tail has left, or the old track would cut out mid-fade.
    const length = Math.max(0.25, Math.min(seconds, left));
    const now = this.audioCtx.currentTime;
    const startOut = Math.max(0, Math.min(1, outgoing.gain.gain.value));
    const fadeOut = startOut === 1 ? CROSSFADE_CURVES.fadeOut : CROSSFADE_CURVES.fadeOut.map((v) => v * startOut);
    outgoing.gain.gain.cancelScheduledValues(now);
    outgoing.gain.gain.setValueCurveAtTime(fadeOut, now, length);
    inGain.gain.cancelScheduledValues(now);
    inGain.gain.setValueCurveAtTime(CROSSFADE_CURVES.fadeIn, now, length);
    if (outgoing.timer !== null) clearTimeout(outgoing.timer);
    outgoing.timer = window.setTimeout(() => {
      if (this.outgoing === outgoing) this.stopOutgoing();
    }, length * 1000 + 100);
  }

  /** Silence and unload the crossfade tail at once; the active deck plays at full gain. */
  public stopOutgoing(): void {
    const outgoing = this.outgoing;
    if (outgoing) {
      this.outgoing = null;
      if (outgoing.timer !== null) clearTimeout(outgoing.timer);
      outgoing.audio.removeEventListener('ended', outgoing.onEnded);
      outgoing.audio.pause();
      outgoing.audio.removeAttribute('src');
      outgoing.audio.load();
      this.resetDeckGain(outgoing.audio);
    }
    this.resetDeckGain(this.audio);
  }

  private resetDeckGain(deck: HTMLAudioElement): void {
    const gain = this.deckGains.get(deck);
    if (!gain || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(1, now);
  }

  public getGraphInfo() {
    return {
      sampleRate: this.isAudioCtxConnected ? this.audioCtx?.sampleRate : undefined,
      equalizer: this.isEqEnabled,
      tube: this.isTubeEnabled,
      spatial: this.isSpatialEnabled,
      normalization: this.isLoudnessEnabled,
    };
  }

  public hasExclusiveSession(): boolean {
    return this.exclusive !== null;
  }

  public isExclusiveActive(): boolean {
    return Boolean(this.exclusive?.ready);
  }

  public takeInterruptedPosition(): number | null {
    const position = this.interruptedPosition;
    this.interruptedPosition = null;
    return position;
  }

  public async stopExclusive(): Promise<void> {
    this.interruptedPosition = null;
    const session = this.exclusive;
    if (!session) return;
    this.exclusive = null;
    useAudioOutputStore.setState({ status: { mode: 'shared' } });
    await window.electronAPI?.controlExclusiveAudio?.(session.id, 'stop').catch(() => false);
  }

  private handleExclusiveEvent = (event: ExclusiveAudioEvent) => {
    const session = this.exclusive;
    if (!session?.ready || session.id !== event.id) return;
    if (event.type === 'time') {
      session.position = event.position;
      this.audio.dispatchEvent(new Event('timeupdate'));
      return;
    }
    this.exclusive = null;
    if (event.type === 'interrupted') {
      this.interruptedPosition = session.position;
      useAudioOutputStore.setState({ status: { mode: 'fallback', reason: event.reason } });
      this.audio.dispatchEvent(new Event('pause'));
    } else {
      useAudioOutputStore.setState({ status: { mode: 'shared' } });
      this.audio.dispatchEvent(new Event('ended'));
    }
  };

  private interruptExclusive(id: string, reason: string) {
    this.handleExclusiveEvent({ type: 'interrupted', id, reason });
    void window.electronAPI?.controlExclusiveAudio?.(id, 'stop').catch(() => false);
  }

  public async openExclusive(track: Track, endpointId: string, readBlob: () => Promise<Blob | undefined>): Promise<boolean> {
    const api = window.electronAPI;
    const filename = track.path?.split(/[\\/]/).pop() || track.fileName || `audio.${track.format?.toLowerCase()}`;
    if (track.source !== 'local' || !EXCLUSIVE_FILE_PATTERN.test(filename) || !api?.startExclusiveAudio) {
      useAudioOutputStore.setState({ status: { mode: 'fallback', reason: 'WASAPI Exclusive thử nghiệm hỗ trợ tệp lossless cục bộ (FLAC, WAV, AIFF, APE, ALAC) trên Windows.' } });
      return false;
    }

    this.unsubscribeExclusive ??= api.onExclusiveAudioEvent?.(this.handleExclusiveEvent);
    this.stopOutgoing();
    const session = { id: crypto.randomUUID(), ready: false, position: 0, duration: 0 };
    this.exclusive = session;
    this.audio.pause();
    this.audio.removeAttribute('src');
    this.audio.load();
    useAudioOutputStore.setState({ status: { mode: 'opening' } });

    const args = { id: session.id, path: track.path, filename, deviceId: endpointId };
    let result: ExclusiveAudioResult;
    try {
      // A running Web Audio graph can still hold the Windows endpoint when
      // its media element is paused. Suspend it before opening WASAPI.
      if (this.audioCtx?.state === 'running') await this.audioCtx.suspend();
      if (this.exclusive !== session) return false;
      result = await api.startExclusiveAudio(args);
      if (this.exclusive !== session) return false;
      if (!result.ok && result.needsCopy) {
        const blob = track.fileHandle || await readBlob();
        if (blob && blob.size <= 256 * 1024 * 1024) {
          const bytes = await blob.arrayBuffer();
          if (this.exclusive !== session) return false;
          result = await api.startExclusiveAudio({ ...args, bytes });
        }
      }
    } catch {
      result = { ok: false, reason: 'Không kết nối được đường phát WASAPI.' };
    }
    if (this.exclusive !== session) return false;
    if (!result.ok) {
      this.exclusive = null;
      useAudioOutputStore.setState({ status: { mode: 'fallback', reason: result.reason } });
      return false;
    }
    session.ready = true;
    session.duration = result.duration;
    useAudioOutputStore.setState({ status: { mode: 'exclusive', details: result } });
    return true;
  }

  public initAudioContext(): void {
    if (this.isAudioCtxConnected) return;
    try {
      const AudioCtxClass =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxClass) return;

      this.audioCtx = new AudioCtxClass();
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 128;
      this.analyser.smoothingTimeConstant = 0.8;
      this.analyserHd = this.audioCtx.createAnalyser();
      this.analyserHd.fftSize = 1024;
      this.analyserHd.smoothingTimeConstant = 0.5;

      // Both decks feed one bus, so EQ and the effects below apply to the mix of a crossfade.
      const deckBus = this.audioCtx.createGain();
      for (const deck of this.decks) {
        const source = this.audioCtx.createMediaElementSource(deck);
        const level = this.audioCtx.createGain();
        level.gain.value = 10 ** ((this.levelDb.get(deck) ?? 0) / 20);
        const gain = this.audioCtx.createGain();
        source.connect(level);
        level.connect(gain);
        gain.connect(deckBus);
        this.levelGains.set(deck, level);
        this.deckGains.set(deck, gain);
      }

      // Create 10 BiquadFilter nodes for 10-Band Equalizer
      this.filters = EQ_FREQUENCIES.map((freq, index) => {
        const filter = this.audioCtx!.createBiquadFilter();
        if (index === 0) {
          filter.type = 'lowshelf';
        } else if (index === EQ_FREQUENCIES.length - 1) {
          filter.type = 'highshelf';
        } else {
          filter.type = 'peaking';
          filter.Q.value = 1.4;
        }
        filter.frequency.value = freq;
        filter.gain.value = this.isEqEnabled ? this.currentGains[index] : 0;
        return filter;
      });

      // Chain 10 Equalizer filters; bypassed while the EQ is off or flat.
      for (let i = 1; i < this.filters.length; i++) this.filters[i - 1].connect(this.filters[i]);
      const eqWet = this.audioCtx.createGain();
      const eqDry = this.audioCtx.createGain();
      this.filters[this.filters.length - 1].connect(eqWet);
      deckBus.connect(eqDry);
      // Parametric EQ stage; its filter chain is (re)built by rebuildParametricEq().
      this.peqIn = this.audioCtx.createGain();
      this.peqOut = this.audioCtx.createGain();
      eqWet.connect(this.peqIn);
      eqDry.connect(this.peqIn);
      this.eqBranch = new SwitchableBranch(this.audioCtx, deckBus, this.filters[0], eqWet, eqDry);
      this.applyEqualizerBranch(false);
      this.rebuildParametricEq();
      const eqOutNode: AudioNode = this.peqOut;

      // --- DSP Node 1: Tube Amp Warmth ---
      this.tubeShaper = this.audioCtx.createWaveShaper();
      this.tubeShaper.curve = this.getTubeCurve(this.tubeDrive);
      this.tubeShaper.oversample = '4x';

      this.tubeDryGain = this.audioCtx.createGain();
      this.tubeWetGain = this.audioCtx.createGain();
      const tubeMixer = this.audioCtx.createGain();

      eqOutNode.connect(this.tubeDryGain);
      this.tubeShaper.connect(this.tubeWetGain);

      this.tubeDryGain.connect(tubeMixer);
      this.tubeWetGain.connect(tubeMixer);
      this.tubeBranch = new SwitchableBranch(this.audioCtx, eqOutNode, this.tubeShaper, this.tubeWetGain, this.tubeDryGain);
      this.applyTubeWarmthNodes(false);

      // --- DSP Node 2: 3D Spatial Audio Widener (mid/side matrix) ---
      // Up-mix mono (and down-mix multichannel) to stereo first so the
      // splitter always gets two real channels; otherwise mono files would
      // end up in the left speaker only.
      const stereoIn = this.audioCtx.createGain();
      stereoIn.channelCount = 2;
      stereoIn.channelCountMode = 'explicit';
      stereoIn.channelInterpretation = 'speakers';
      const splitter = this.audioCtx.createChannelSplitter(2);
      const spatialMixer = this.audioCtx.createChannelMerger(2);
      tubeMixer.connect(stereoIn);
      // Off: the stereo signal goes straight on, skipping the matrix.
      const spatialWet = this.audioCtx.createGain();
      const spatialDry = this.audioCtx.createGain();
      const spatialOut = this.audioCtx.createGain();
      spatialMixer.connect(spatialWet);
      stereoIn.connect(spatialDry);
      spatialWet.connect(spatialOut);
      spatialDry.connect(spatialOut);
      this.spatialBranch = new SwitchableBranch(this.audioCtx, stereoIn, splitter, spatialWet, spatialDry);

      this.spatialSameGains = [0, 1].map((channel) => {
        const gain = this.audioCtx!.createGain();
        splitter.connect(gain, channel);
        gain.connect(spatialMixer, 0, channel);
        return gain;
      });
      this.spatialCrossGains = [0, 1].map((channel) => {
        const gain = this.audioCtx!.createGain();
        splitter.connect(gain, channel);
        gain.connect(spatialMixer, 0, 1 - channel);
        return gain;
      });
      this.applySpatialAudioNodes(false);

      // --- DSP Node 3: peak limiter behind volume levelling ---
      // Levelling itself is the per-deck gain above; this only catches peaks that EQ, tube or
      // a positive levelling gain push past full scale. Below −1 dBFS it is transparent.
      this.compressor = this.audioCtx.createDynamicsCompressor();
      this.compressor.threshold.value = LIMITER_THRESHOLD_DB;
      this.compressor.knee.value = 0;
      this.compressor.ratio.value = LIMITER_RATIO;
      this.compressor.attack.value = 0.002;
      this.compressor.release.value = 0.1;

      this.compWetGain = this.audioCtx.createGain();
      this.compBypassGain = this.audioCtx.createGain();
      const compOutMixer = this.audioCtx.createGain();

      spatialOut.connect(this.compBypassGain);

      this.compressor.connect(this.compWetGain);
      this.compWetGain.connect(compOutMixer);
      this.compBypassGain.connect(compOutMixer);
      this.limiterBranch = new SwitchableBranch(this.audioCtx, spatialOut, this.compressor, this.compWetGain, this.compBypassGain);

      // Exactly one branch is audible; summing both would double the signal.
      this.applyLoudnessNodes(false);

      // Connect to Analyser and Speakers
      compOutMixer.connect(this.analyser);
      compOutMixer.connect(this.analyserHd);
      this.analyser.connect(this.audioCtx.destination);

      this.isAudioCtxConnected = true;
    } catch (err) {
      console.warn('AudioContext init error:', err);
    }
  }

  private createTubeCurve(drive: number): Float32Array<ArrayBuffer> {
    const k = drive / 10;
    const n_samples = 44100;
    const curve = new Float32Array(n_samples);
    const deg = Math.PI / 180;
    for (let i = 0; i < n_samples; ++i) {
      const x = (i * 2) / n_samples - 1;
      // Soft tube warmth transfer curve
      curve[i] = ((3 + k) * x * 20 * deg) / (Math.PI + k * Math.abs(x));
    }
    return curve;
  }

  private applyTubeWarmthNodes(smooth = true): void {
    if (!this.tubeBranch) return;
    const wet = this.isTubeEnabled ? (this.tubeDrive / 100) * 0.7 : 0;
    this.tubeBranch.set(this.isTubeEnabled && wet > 0, wet, 1 - wet * 0.5, smooth);
  }

  /** The graphic EQ only runs while it is on and at least one band is not at 0 dB. */
  private applyEqualizerBranch(smooth = true): void {
    const active = this.isEqEnabled && this.currentGains.some((gain) => gain !== 0);
    this.eqBranch?.set(active, 1, active ? 0 : 1, smooth);
  }

  private applySpatialAudioNodes(smooth = true): void {
    if (this.spatialSameGains.length !== 2 || this.spatialCrossGains.length !== 2) return;
    this.spatialBranch?.set(this.isSpatialEnabled, 1, this.isSpatialEnabled ? 0 : 1, smooth);
    // k = 1 is the original stereo image; k > 1 boosts the side signal.
    // Mono content (L = R) is unchanged at any width, so there is no comb
    // filtering and no level jump for centred vocals.
    const width = Math.max(0, Math.min(100, this.spatialWidth));
    const k = this.isSpatialEnabled ? 1 + (width / 100) * 0.8 : 1;
    const same = (1 + k) / 2;
    const cross = (1 - k) / 2;
    for (const gain of this.spatialSameGains) gain.gain.value = same;
    for (const gain of this.spatialCrossGains) gain.gain.value = cross;
  }

  public setTubeWarmth(enabled: boolean, drive: number): void {
    this.isTubeEnabled = enabled;
    const driveChanged = drive !== this.tubeDrive;
    this.tubeDrive = drive;
    // Rebuilding the 44,100-point curve on every slider step is wasted work;
    // only rebuild when the drive actually changes, from a small cache.
    if (driveChanged && this.tubeShaper && this.audioCtx) {
      this.tubeShaper.curve = this.getTubeCurve(drive);
    }
    this.applyTubeWarmthNodes();
  }

  private tubeCurveCache = new Map<number, Float32Array<ArrayBuffer>>();

  private getTubeCurve(drive: number): Float32Array<ArrayBuffer> {
    const key = Math.round(drive);
    let curve = this.tubeCurveCache.get(key);
    if (!curve) {
      curve = this.createTubeCurve(key);
      this.tubeCurveCache.set(key, curve);
      if (this.tubeCurveCache.size > 16) this.tubeCurveCache.delete(this.tubeCurveCache.keys().next().value as number);
    }
    return curve;
  }

  public setSpatialAudio(enabled: boolean, width: number): void {
    this.isSpatialEnabled = enabled;
    this.spatialWidth = width;
    this.applySpatialAudioNodes();
  }

  private applyLoudnessNodes(smooth: boolean): void {
    // Exactly one branch is audible; summing both would double the signal.
    const on = this.isLoudnessEnabled;
    this.limiterBranch?.set(on, LIMITER_MAKEUP_UNDO, on ? 0 : 1, smooth);
  }

  /**
   * Volume-levelling gain (dB) for the active deck's track. `rampSeconds` glides to it, for a
   * correction that arrives after the track has started.
   */
  public setTrackGain(db: number, rampSeconds = 0): void {
    const deck = this.audio;
    const safe = Number.isFinite(db) ? Math.max(-30, Math.min(12, db)) : 0;
    this.levelDb.set(deck, safe);
    const gain = this.levelGains.get(deck);
    if (!gain || !this.audioCtx) return;
    const now = this.audioCtx.currentTime;
    const target = 10 ** (safe / 20);
    gain.gain.cancelScheduledValues(now);
    gain.gain.setValueAtTime(gain.gain.value, now);
    if (rampSeconds > 0) gain.gain.linearRampToValueAtTime(target, now + rampSeconds);
    else gain.gain.setValueAtTime(target, now);
  }

  public getTrackGainDb(): number {
    return this.levelDb.get(this.audio) ?? 0;
  }

  public setLoudnessNormalization(enabled: boolean): void {
    this.isLoudnessEnabled = enabled;
    this.applyLoudnessNodes(true);
  }

  public isFading(): boolean {
    return this.fadeInterval !== null;
  }

  public resumeContext(): void {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      this.audioCtx.resume();
    }
  }

  public setPlaybackRate(rate: number): void {
    const safeRate = Math.max(0.25, Math.min(3.0, rate));
    this.audio.playbackRate = safeRate;
  }

  public setPreservesPitch(preserve: boolean): void {
    this.audio.preservesPitch = preserve;
    (this.audio as unknown as { webkitPreservesPitch?: boolean }).webkitPreservesPitch = preserve;
  }

  public getPlaybackRate(): number {
    return this.audio.playbackRate || 1.0;
  }

  public setEqualizerBand(index: number, gainDb: number): void {
    if (index >= 0 && index < this.currentGains.length) {
      this.currentGains[index] = gainDb;
      if (this.filters[index] && this.isEqEnabled) {
        this.filters[index].gain.value = gainDb;
      }
      this.applyEqualizerBranch();
    }
  }

  public setEqualizerGains(gains: number[]): void {
    this.currentGains = [...gains];
    if (this.filters.length > 0) {
      for (let i = 0; i < this.filters.length; i++) {
        this.filters[i].gain.value = this.isEqEnabled ? (gains[i] || 0) : 0;
      }
    }
    this.applyEqualizerBranch();
  }

  public setEqualizerEnabled(enabled: boolean): void {
    this.isEqEnabled = enabled;
    if (this.filters.length > 0) {
      for (let i = 0; i < this.filters.length; i++) {
        this.filters[i].gain.value = enabled ? (this.currentGains[i] || 0) : 0;
      }
    }
    this.applyEqualizerBranch();
  }

  public setParametricEq(enabled: boolean, preampDb: number, bands: readonly PeqBand[]): void {
    this.peqState = { enabled, preampDb, bands: bands.map((band) => ({ ...band })) };
    this.rebuildParametricEq();
  }

  private rebuildParametricEq(): void {
    const ctx = this.audioCtx;
    if (!ctx || !this.peqIn || !this.peqOut) return;
    const { enabled, preampDb, bands } = this.peqState;
    const now = ctx.currentTime;
    const out = ctx.createGain();
    out.gain.setValueAtTime(0, now);
    out.gain.linearRampToValueAtTime(enabled ? 10 ** (preampDb / 20) : 1, now + PEQ_SWAP_SECONDS);
    const nodes: AudioNode[] = [];
    let last: AudioNode = this.peqIn;
    if (enabled) {
      for (const band of bands) {
        if (!band.enabled) continue;
        const { b, a } = bandCoefficients(band, ctx.sampleRate);
        const node = ctx.createIIRFilter(b, a);
        last.connect(node);
        nodes.push(node);
        last = node;
      }
    }
    last.connect(out);
    out.connect(this.peqOut);
    const chain: PeqChain = { first: nodes[0] ?? out, nodes, out };

    const old = this.peqChain;
    this.peqChain = chain;
    if (!old) return;
    old.out.gain.cancelScheduledValues(now);
    old.out.gain.setValueAtTime(old.out.gain.value, now);
    old.out.gain.linearRampToValueAtTime(0, now + PEQ_SWAP_SECONDS);
    const peqIn = this.peqIn;
    window.setTimeout(() => {
      try {
        peqIn.disconnect(old.first);
      } catch { /* already gone */ }
      for (const node of old.nodes) node.disconnect();
      old.out.disconnect();
    }, PEQ_SWAP_SECONDS * 1000 + 60);
  }

  public getGains(): number[] {
    return [...this.currentGains];
  }

  public load(src: string): void {
    const preloaded = this.preloadedSrc;
    this.preloadedSrc = '';
    // The active deck already holds this source, buffered by preload().
    if (src && preloaded === src && this.audio.getAttribute('src') === src && !this.audio.error) return;
    if (!src) {
      this.audio.removeAttribute('src');
      this.audio.load();
      return;
    }
    this.setSource(this.audio, src);
  }

  private setSource(deck: HTMLAudioElement, src: string): void {
    if (src.startsWith('blob:') || src.startsWith('file:') || src.startsWith('data:')) {
      deck.removeAttribute('crossorigin');
    } else {
      deck.crossOrigin = 'anonymous';
    }
    if (deck.getAttribute('src') === src) deck.load();
    else deck.src = src;
  }

  public async play(): Promise<void> {
    const exclusive = this.exclusive;
    if (exclusive?.ready) {
      if (!await window.electronAPI?.controlExclusiveAudio?.(exclusive.id, 'play').catch(() => false)) {
        if (this.exclusive === exclusive) this.interruptExclusive(
          exclusive.id, 'Không thể phát qua WASAPI. Bấm Phát để tiếp tục ở chế độ chia sẻ.',
        );
        throw new Error('WASAPI playback unavailable');
      }
      if (this.exclusive === exclusive) this.audio.dispatchEvent(new Event('play'));
      return;
    }
    this.initAudioContext();
    this.resumeContext();
    return this.audio.play();
  }

  public pause(): void {
    if (this.exclusive?.ready) {
      const { id } = this.exclusive;
      void window.electronAPI?.controlExclusiveAudio?.(id, 'pause').catch(() => false).then((paused) => {
        if (this.exclusive?.id !== id) return;
        if (paused) this.audio.dispatchEvent(new Event('pause'));
        else this.interruptExclusive(id, 'Không điều khiển được WASAPI. Bấm Phát để tiếp tục ở chế độ chia sẻ.');
      });
      return;
    }
    this.audio.pause();
  }

  public seek(seconds: number): void {
    if (!Number.isNaN(seconds) && Number.isFinite(seconds)) {
      if (this.exclusive?.ready) {
        const target = Math.max(0, Math.min(seconds, this.exclusive.duration));
        void window.electronAPI?.controlExclusiveAudio?.(this.exclusive.id, 'seek', target).catch(() => {});
        return;
      }
      this.audio.currentTime = Math.max(0, Math.min(seconds, this.audio.duration || seconds));
    }
  }

  public setVolume(vol: number): void {
    this.cancelFade();
    const volume = Math.max(0, Math.min(1, vol));
    this.audio.volume = volume;
    // Mute and volume changes also reach a crossfade tail that is still sounding.
    if (this.outgoing) this.outgoing.audio.volume = volume;
  }

  public cancelFade(): void {
    if (this.fadeInterval) clearInterval(this.fadeInterval);
    this.fadeInterval = null;
    const resolve = this.fadeResolve;
    this.fadeResolve = null;
    resolve?.(false);
  }

  public fadeVolume(targetVol: number, durationMs = 1500): Promise<boolean> {
    this.cancelFade();
    return new Promise((resolve) => {

      const startVol = this.audio.volume;
      const safeTarget = Math.max(0, Math.min(1, targetVol));
      const steps = 30;
      const stepTime = durationMs / steps;
      let currentStep = 0;
      this.fadeResolve = resolve;

      if (durationMs <= 0) {
        this.audio.volume = safeTarget;
        this.fadeResolve = null;
        resolve(true);
        return;
      }

      this.fadeInterval = window.setInterval(() => {
        currentStep++;
        const progress = currentStep / steps;
        const newVol = startVol + (safeTarget - startVol) * progress;
        this.audio.volume = Math.max(0, Math.min(1, newVol));

        if (currentStep >= steps) {
          if (this.fadeInterval) clearInterval(this.fadeInterval);
          this.fadeInterval = null;
          this.audio.volume = safeTarget;
          const finish = this.fadeResolve;
          this.fadeResolve = null;
          finish?.(true);
        }
      }, stepTime);
    });
  }

  public getVolume(): number {
    return this.audio.volume;
  }

  public getCurrentTime(): number {
    return this.exclusive?.ready ? this.exclusive.position : this.audio.currentTime;
  }

  public getDuration(): number {
    return this.exclusive?.ready ? this.exclusive.duration : this.audio.duration || 0;
  }

  public getAudioElement(): HTMLAudioElement {
    return this.audio;
  }

  /** Fine spectrum (512 bins) plus the sample rate, for the ambient visualizer. */
  public getHdSpectrum(): { data: Uint8Array; sampleRate: number } {
    if (!this.analyserHd || !this.audioCtx || this.exclusive) {
      return { data: this.hdData.fill(0), sampleRate: 48000 };
    }
    if (this.hdData.length !== this.analyserHd.frequencyBinCount) {
      this.hdData = new Uint8Array(this.analyserHd.frequencyBinCount);
    }
    this.analyserHd.getByteFrequencyData(this.hdData);
    return { data: this.hdData, sampleRate: this.audioCtx.sampleRate };
  }

  public getFrequencyData(): Uint8Array {
    if (!this.analyser || this.exclusive) {
      return this.emptySpectrum;
    }
    if (this.frequencyData.length !== this.analyser.frequencyBinCount) {
      this.frequencyData = new Uint8Array(this.analyser.frequencyBinCount);
    }
    this.analyser.getByteFrequencyData(this.frequencyData);
    return this.frequencyData;
  }
}

export const audioEngine = new AudioEngine();

