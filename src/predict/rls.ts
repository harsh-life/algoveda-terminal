/**
 * Recursive least squares with a forgetting factor. It is a linear regression that updates one sample at a time,
 * so the weights keep moving as new results arrive. A forgetting factor below 1 makes old samples count less,
 * which lets it adapt when the market changes character.
 */
const MAX_VAR = 1e4;

export class RLS {
  w: Float64Array;
  P: Float64Array; // d x d, row-major
  n = 0;

  constructor(readonly d: number, delta = 50) {
    this.w = new Float64Array(d);
    this.P = new Float64Array(d * d);
    for (let i = 0; i < d; i++) this.P[i * d + i] = delta;
  }

  predict(x: ArrayLike<number>): number {
    let s = 0;
    for (let i = 0; i < this.d; i++) s += this.w[i] * x[i];
    return s;
  }

  /** One update. Returns the error that was seen before learning from it. */
  update(x: ArrayLike<number>, y: number, lambda: number): number {
    const d = this.d;
    if (!Number.isFinite(y)) return 0;
    for (let i = 0; i < d; i++) if (!Number.isFinite(x[i])) return 0;
    const Px = new Float64Array(d);
    for (let i = 0; i < d; i++) {
      let s = 0;
      for (let j = 0; j < d; j++) s += this.P[i * d + j] * x[j];
      Px[i] = s;
    }
    let denom = lambda;
    for (let i = 0; i < d; i++) denom += x[i] * Px[i];
    const err = y - this.predict(x);
    for (let i = 0; i < d; i++) this.w[i] += (Px[i] / denom) * err;
    // P must stay symmetric and positive, or the weights run away. Each pair is computed once and mirrored.
    for (let i = 0; i < d; i++) {
      for (let j = i; j < d; j++) this.P[i * d + j] = this.P[j * d + i] = (this.P[i * d + j] - (Px[i] * Px[j]) / denom) / lambda;
    }
    // Forgetting inflates P along inputs that have gone quiet. Shrink that row AND column together:
    // cutting the diagonal alone leaves a matrix that is no longer a covariance.
    for (let i = 0; i < d; i++) {
      const v = this.P[i * d + i];
      if (v <= MAX_VAR) continue;
      const k = Math.sqrt(MAX_VAR / v);
      for (let j = 0; j < d; j++) {
        this.P[i * d + j] *= k;
        this.P[j * d + i] *= k;
      }
    }
    for (let i = 0; i < d * d; i++) if (!Number.isFinite(this.P[i])) { this.P.fill(0); for (let k = 0; k < d; k++) this.P[k * d + k] = 50; break; }
    for (let i = 0; i < d; i++) if (!Number.isFinite(this.w[i])) this.w[i] = 0;
    this.n++;
    return err;
  }

  toJSON() {
    return { d: this.d, w: Array.from(this.w), P: Array.from(this.P), n: this.n };
  }
  static fromJSON(o: { d: number; w: number[]; P: number[]; n: number }): RLS {
    const r = new RLS(o.d);
    r.w = Float64Array.from(o.w);
    r.P = Float64Array.from(o.P);
    r.n = o.n;
    return r;
  }
}

export function normCdf(z: number): number {
  // Abramowitz and Stegun 7.1.26
  const t = 1 / (1 + 0.2316419 * Math.abs(z));
  const d = 0.3989423 * Math.exp((-z * z) / 2);
  const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
  return z > 0 ? 1 - p : p;
}

/** Rank correlation between two equal length arrays. */
export function spearman(a: number[], b: number[]): number {
  const n = a.length;
  if (n < 3) return 0;
  const rk = (v: number[]) => {
    const idx = v.map((x, i) => [x, i] as const).sort((p, q) => p[0] - q[0]);
    const r = new Array<number>(n);
    idx.forEach(([, i], k) => (r[i] = k));
    return r;
  };
  const ra = rk(a), rb = rk(b), m = (n - 1) / 2;
  let sab = 0, saa = 0, sbb = 0;
  for (let i = 0; i < n; i++) { sab += (ra[i] - m) * (rb[i] - m); saa += (ra[i] - m) ** 2; sbb += (rb[i] - m) ** 2; }
  return saa && sbb ? sab / Math.sqrt(saa * sbb) : 0;
}
