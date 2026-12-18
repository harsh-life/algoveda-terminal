import type { Bar } from "./types.js";

/**
 * All indicators are CAUSAL: out[i] depends only on inputs[0..i].
 * Warm-up positions are NaN. A test enforces this (no lookahead).
 */
const nan = (n: number) => new Array<number>(n).fill(NaN);

export const closes = (b: Bar[]) => b.map((x) => x.c);
export const highs = (b: Bar[]) => b.map((x) => x.h);
export const lows = (b: Bar[]) => b.map((x) => x.l);
export const volumes = (b: Bar[]) => b.map((x) => x.v);

export function sma(v: number[], n: number): number[] {
  const out = nan(v.length);
  let s = 0;
  let bad = 0; // count NaNs in window
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) bad++;
    else s += v[i];
    if (i >= n) {
      if (Number.isNaN(v[i - n])) bad--;
      else s -= v[i - n];
    }
    if (i >= n - 1 && bad === 0) out[i] = s / n;
  }
  return out;
}

export function ema(v: number[], n: number): number[] {
  const out = nan(v.length);
  const k = 2 / (n + 1);
  let prev = NaN;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) continue;
    if (Number.isNaN(prev)) {
      seedSum += v[i];
      seedCount++;
      if (seedCount === n) {
        prev = seedSum / n;
        out[i] = prev;
      }
    } else {
      prev = v[i] * k + prev * (1 - k);
      out[i] = prev;
    }
  }
  return out;
}

/** Wilder smoothing (RMA) seeded with the SMA of the first n valid values. */
export function rma(v: number[], n: number): number[] {
  const out = nan(v.length);
  let prev = NaN;
  let seedSum = 0;
  let seedCount = 0;
  for (let i = 0; i < v.length; i++) {
    if (Number.isNaN(v[i])) continue;
    if (Number.isNaN(prev)) {
      seedSum += v[i];
      seedCount++;
      if (seedCount === n) {
        prev = seedSum / n;
        out[i] = prev;
      }
    } else {
      prev = (prev * (n - 1) + v[i]) / n;
      out[i] = prev;
    }
  }
  return out;
}

export function rsi(c: number[], n = 14): number[] {
  const gain = nan(c.length);
  const loss = nan(c.length);
  for (let i = 1; i < c.length; i++) {
    const d = c[i] - c[i - 1];
    gain[i] = d > 0 ? d : 0;
    loss[i] = d < 0 ? -d : 0;
  }
  const ag = rma(gain, n);
  const al = rma(loss, n);
  return c.map((_, i) => {
    if (Number.isNaN(ag[i]) || Number.isNaN(al[i])) return NaN;
    if (al[i] === 0) return ag[i] === 0 ? 50 : 100;
    return 100 - 100 / (1 + ag[i] / al[i]);
  });
}

export function trueRange(b: Bar[]): number[] {
  return b.map((x, i) => (i === 0 ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c))));
}

export function atr(b: Bar[], n = 14): number[] {
  return rma(trueRange(b), n);
}

export function macd(c: number[], fast = 12, slow = 26, signal = 9) {
  const ef = ema(c, fast);
  const es = ema(c, slow);
  const line = c.map((_, i) => (Number.isNaN(ef[i]) || Number.isNaN(es[i]) ? NaN : ef[i] - es[i]));
  const sig = ema(line, signal);
  const hist = line.map((x, i) => (Number.isNaN(x) || Number.isNaN(sig[i]) ? NaN : x - sig[i]));
  return { line, signal: sig, hist };
}

export function stdev(v: number[], n: number): number[] {
  const out = nan(v.length);
  for (let i = n - 1; i < v.length; i++) {
    let s = 0;
    let ok = true;
    for (let j = i - n + 1; j <= i; j++) {
      if (Number.isNaN(v[j])) {
        ok = false;
        break;
      }
      s += v[j];
    }
    if (!ok) continue;
    const m = s / n;
    let q = 0;
    for (let j = i - n + 1; j <= i; j++) q += (v[j] - m) ** 2;
    out[i] = Math.sqrt(q / (n - 1));
  }
  return out;
}

export function bollinger(c: number[], n = 20, k = 2) {
  const mid = sma(c, n);
  const sd = stdev(c, n);
  return {
    mid,
    upper: mid.map((m, i) => m + k * sd[i]),
    lower: mid.map((m, i) => m - k * sd[i]),
    /** %B: 0 at lower band, 1 at upper band */
    pctB: c.map((x, i) => (sd[i] > 0 ? (x - (mid[i] - k * sd[i])) / (2 * k * sd[i]) : NaN)),
  };
}

export function adx(b: Bar[], n = 14) {
  const len = b.length;
  const plusDM = nan(len);
  const minusDM = nan(len);
  for (let i = 1; i < len; i++) {
    const up = b[i].h - b[i - 1].h;
    const dn = b[i - 1].l - b[i].l;
    plusDM[i] = up > dn && up > 0 ? up : 0;
    minusDM[i] = dn > up && dn > 0 ? dn : 0;
  }
  const tr = trueRange(b);
  tr[0] = NaN;
  const atrN = rma(tr, n);
  const pS = rma(plusDM, n);
  const mS = rma(minusDM, n);
  const plusDI = b.map((_, i) => (atrN[i] > 0 ? (100 * pS[i]) / atrN[i] : NaN));
  const minusDI = b.map((_, i) => (atrN[i] > 0 ? (100 * mS[i]) / atrN[i] : NaN));
  const dx = b.map((_, i) => {
    const s = plusDI[i] + minusDI[i];
    return s > 0 ? (100 * Math.abs(plusDI[i] - minusDI[i])) / s : NaN;
  });
  return { adx: rma(dx, n), plusDI, minusDI };
}

/** Highest high / lowest low of the PRIOR n bars (excludes the current bar -> breakout-safe). */
export function priorHigh(b: Bar[], n: number): number[] {
  const out = nan(b.length);
  for (let i = n; i < b.length; i++) {
    let m = -Infinity;
    for (let j = i - n; j < i; j++) m = Math.max(m, b[j].h);
    out[i] = m;
  }
  return out;
}
export function priorLow(b: Bar[], n: number): number[] {
  const out = nan(b.length);
  for (let i = n; i < b.length; i++) {
    let m = Infinity;
    for (let j = i - n; j < i; j++) m = Math.min(m, b[j].l);
    out[i] = m;
  }
  return out;
}

export function roc(c: number[], n: number): number[] {
  return c.map((x, i) => (i >= n && c[i - n] > 0 ? x / c[i - n] - 1 : NaN));
}

export function zscore(v: number[], n: number): number[] {
  const m = sma(v, n);
  const s = stdev(v, n);
  return v.map((x, i) => (s[i] > 0 ? (x - m[i]) / s[i] : NaN));
}

/** Supertrend (ATR-band trend follower). dir: +1 uptrend, -1 downtrend. */
export function supertrend(b: Bar[], n = 10, mult = 3) {
  const a = atr(b, n);
  const len = b.length;
  const line = nan(len);
  const dir = nan(len);
  let finalUpper = NaN;
  let finalLower = NaN;
  for (let i = 0; i < len; i++) {
    if (Number.isNaN(a[i])) continue;
    const hl2 = (b[i].h + b[i].l) / 2;
    const basicUpper = hl2 + mult * a[i];
    const basicLower = hl2 - mult * a[i];
    if (Number.isNaN(finalUpper)) {
      finalUpper = basicUpper;
      finalLower = basicLower;
      dir[i] = b[i].c >= hl2 ? 1 : -1;
    } else {
      const prevClose = b[i - 1].c;
      finalUpper = basicUpper < finalUpper || prevClose > finalUpper ? basicUpper : finalUpper;
      finalLower = basicLower > finalLower || prevClose < finalLower ? basicLower : finalLower;
      const prevDir = dir[i - 1];
      if (prevDir === 1) dir[i] = b[i].c < finalLower ? -1 : 1;
      else dir[i] = b[i].c > finalUpper ? 1 : -1;
    }
    line[i] = dir[i] === 1 ? finalLower : finalUpper;
  }
  return { line, dir };
}

export function avgVolume(b: Bar[], n = 20): number[] {
  return sma(volumes(b), n);
}

/** Annualised realised volatility from log returns over n bars. */
export function realisedVol(c: number[], n = 60): number[] {
  const r = c.map((x, i) => (i > 0 && c[i - 1] > 0 && x > 0 ? Math.log(x / c[i - 1]) : NaN));
  return stdev(r, n).map((s) => s * Math.sqrt(252));
}

/** Rolling maximum of v over the last n values INCLUDING the current one. */
export function rollingMax(v: number[], n: number): number[] {
  const out = new Array<number>(v.length).fill(NaN);
  for (let i = n - 1; i < v.length; i++) {
    let m = -Infinity;
    for (let j = i - n + 1; j <= i; j++) m = Math.max(m, v[j]);
    out[i] = m;
  }
  return out;
}

/** Chaikin money flow over n bars, -1..1: closes near the high on heavy volume = accumulation. */
export function cmf(b: Bar[], n = 60): number[] {
  const mfv = b.map((x) => (x.h > x.l ? ((x.c - x.l - (x.h - x.c)) / (x.h - x.l)) * x.v : 0));
  const sv = sma(mfv, n);
  const vv = sma(b.map((x) => x.v), n);
  return b.map((_, i) => (vv[i] > 0 ? sv[i] / vv[i] : NaN));
}

/** Share of the last n bars on which close was above its own SMA(m): a robust "how consistently trending" measure. */
export function trendConsistency(c: number[], m = 50, n = 60): number[] {
  const s = sma(c, m);
  const above = c.map((x, i) => (Number.isNaN(s[i]) ? NaN : x > s[i] ? 1 : 0));
  return sma(above, n);
}
