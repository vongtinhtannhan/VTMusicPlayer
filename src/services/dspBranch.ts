// A Web Audio processing stage that is taken out of the graph while it is not needed.
//
// Setting a stage's wet gain to 0 still runs every node in it (a 4x-oversampled WaveShaper, a
// DynamicsCompressor, ten biquads...) for every sample. Here the stage's input is disconnected
// once its wet gain has faded out, so a switched-off effect costs nothing. Both gains ramp
// linearly over the same span, so a dry/wet hand-over of identical signals stays at unity.

/** Length of the dry/wet ramp, in seconds. */
export const BRANCH_RAMP_SECONDS = 0.04;
// Disconnect a little after the ramp has reached 0.
const DISCONNECT_DELAY_MS = BRANCH_RAMP_SECONDS * 1000 + 40;

export class SwitchableBranch {
  private connected = false;
  private timer: ReturnType<typeof setTimeout> | null = null;

  /**
   * `source → input → … → wet` is the stage; `dry` (optional) carries the unprocessed signal.
   * The caller wires `source → dry` and `wet`/`dry` onward; this class owns `source → input` only.
   */
  constructor(
    private readonly ctx: BaseAudioContext,
    private readonly source: AudioNode,
    private readonly input: AudioNode,
    private readonly wet: GainNode,
    private readonly dry: GainNode | null = null,
  ) {
    wet.gain.value = 0;
    if (dry) dry.gain.value = 1;
  }

  /** True while the stage is in the graph (including while it fades out). */
  public isConnected(): boolean {
    return this.connected;
  }

  /**
   * Turn the stage on (at `wetLevel`) or off; `dryLevel` is the level of the dry path either way.
   * `smooth: false` jumps at once (used while building the graph, before anything plays).
   */
  public set(on: boolean, wetLevel: number, dryLevel: number, smooth = true): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const now = this.ctx.currentTime;
    // A stage is only disconnected after its wet gain has reached 0, so it fades back in from 0.
    if (on && !this.connected) {
      this.source.connect(this.input);
      this.connected = true;
    }
    this.ramp(this.wet, on ? wetLevel : 0, now, smooth);
    if (this.dry) this.ramp(this.dry, dryLevel, now, smooth);
    if (!on && this.connected) {
      if (!smooth) this.disconnect();
      else this.timer = setTimeout(() => {
        this.timer = null;
        this.disconnect();
      }, DISCONNECT_DELAY_MS);
    }
  }

  private disconnect(): void {
    if (!this.connected) return;
    try {
      this.source.disconnect(this.input);
    } catch { /* already apart */ }
    this.connected = false;
  }

  private ramp(node: GainNode, target: number, now: number, smooth: boolean): void {
    const param = node.gain;
    param.cancelScheduledValues(now);
    if (!smooth) {
      param.value = target;
      return;
    }
    param.setValueAtTime(param.value, now);
    param.linearRampToValueAtTime(target, now + BRANCH_RAMP_SECONDS);
  }
}
