// One Euro filter (Casiez et al. 2012): low jitter at rest, low lag when moving. Time is passed in (ms), never read.

export interface OneEuroParams {
  /** Cutoff (Hz) at rest. Lower = smoother. */
  minCutoff: number;
  /** Speed coefficient: how fast the cutoff rises with speed. Higher = less lag. Landmarks are normalised (0..1). */
  beta: number;
  /** Cutoff (Hz) for the derivative estimate. */
  dCutoff: number;
}

// Assumption (SPEC FR-10 says "configurable", gives no numbers): chosen for 30 fps landmarks in 0..1 units.
export const DEFAULT_ONE_EURO: OneEuroParams = { minCutoff: 1.0, beta: 8, dCutoff: 1.0 };

const alphaFor = (cutoffHz: number, dtSec: number) => {
  const tau = 1 / (2 * Math.PI * cutoffHz);
  return 1 / (1 + tau / dtSec);
};

export class OneEuroFilter {
  private readonly params: OneEuroParams;
  private prevX: number | null = null;
  private prevDx = 0;
  private prevT = 0;
  private prevOut = 0;

  constructor(params: Partial<OneEuroParams> = {}) {
    this.params = { ...DEFAULT_ONE_EURO, ...params };
  }

  /** Filter one sample taken at `tMs`. A timestamp that does not advance returns the previous output. */
  filter(x: number, tMs: number): number {
    if (this.prevX === null) {
      this.prevX = x;
      this.prevT = tMs;
      this.prevOut = x;
      return x;
    }
    const dt = (tMs - this.prevT) / 1000;
    if (!(dt > 0)) return this.prevOut;
    const dx = (x - this.prevX) / dt;
    const aD = alphaFor(this.params.dCutoff, dt);
    const dxHat = aD * dx + (1 - aD) * this.prevDx;
    const cutoff = this.params.minCutoff + this.params.beta * Math.abs(dxHat);
    const a = alphaFor(cutoff, dt);
    const out = a * x + (1 - a) * this.prevOut;
    this.prevX = x;
    this.prevDx = dxHat;
    this.prevT = tMs;
    this.prevOut = out;
    return out;
  }

  reset(): void {
    this.prevX = null;
    this.prevDx = 0;
    this.prevT = 0;
    this.prevOut = 0;
  }
}
