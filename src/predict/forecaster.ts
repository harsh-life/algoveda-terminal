import { RLS, normCdf, spearman } from "./rls.js";
import { atr, closes, rsi, sma, rollingMax } from "../indicators.js";
import type { Bar, Universe } from "../types.js";

/**
 * Daily forecaster with a built-in feedback loop.
 *  1. Every evening it estimates, for every stock, the next opening gap (%) and the 5 day return (%).
 *  2. When the real numbers arrive, it scores the forecast (before learning from it, so the score is honest).
 *  3. Then it learns: the regression weights move toward the miss, a per-stock bias term is corrected,
 *     and if recent errors jump above normal the memory shortens so it adapts faster.
 *  4. Bad misses are written to a notebook with a reason, so you can see what keeps catching it out.
 * Everything uses only information known at the time of the forecast.
 */
export const FEATURE_NAMES = ["bias", "ret1", "ret5", "ret21", "rsi", "stretch", "atrPct", "lastGap", "avgGap5", "volSpike", "off52wHigh", "mkt1", "mkt5", "marketUp"];
const D0 = FEATURE_NAMES.length;
export type GlobalSeries = { name: string; ret: Map<string, number> };
const GAP_CLIP = 15;
const R5_CLIP = 30;

export interface Forecast {
  symbol: string;
  asOf: string;
  close: number;
  gapPct: number;
  gapBand: number; // 80% band half width, in %
  r1Pct: number; // expected close to close move tomorrow, in %
  r5Pct: number;
  r5Band: number;
  probUp: number; // chance the 5 day return is positive
  hitRate: number | null; // how often forecasts of this strength were right so far
  entry: number;
  stop: number;
  target: number;
  expProfitPct: number;
  riskPct: number;
  rewardRisk: number;
}

export interface Miss {
  date: string; // date the result arrived
  symbol: string;
  kind: "gap" | "week";
  predicted: number;
  actual: number;
  reason: string;
}

interface Pending { i: number; date: string; x: number[]; gapSlow: number; gapFast: number; gap: number; r1: number; r5: number; sigG: number; sigW: number; hitBucket: number }
interface DayStat { t: string; n: number; maeGap: number; maeGapBase: number; hitWeek: number; nWeek: number; maeWeek: number; maeWeekBase: number }

export interface ForecasterState {
  gap: ReturnType<RLS["toJSON"]>;
  gapFast?: ReturnType<RLS["toJSON"]>;
  expertIc?: number[];
  weightHist?: { t: string; w: number }[];
  expertW?: number[];
  day: ReturnType<RLS["toJSON"]>;
  wk: ReturnType<RLS["toJSON"]>;
  bias: Record<string, { g: number; w: number; n: number; vg: number; vw: number }>;
  varLongG: number; varShortG: number; varLongW: number; varShortW: number;
  buckets: { n: number; hit: number }[];
  daily: DayStat[];
  misses: Miss[];
  lastDate: string;
  lambdaNow: number;
  topShifts: { name: string; shift: number }[];
}

const BUCKET_EDGES = [0.1, 0.25, 0.5, 0.8, 1.2, Infinity];
const bucketOf = (z: number) => (Number.isFinite(z) ? Math.max(0, BUCKET_EDGES.findIndex((e) => Math.abs(z) < e)) : 0);

export class Forecaster {
  gap: RLS; // slow memory expert (about a year)
  gapFast: RLS; // fast memory expert (about a month)
  expertIc = [0, 0]; // recent daily rank skill of each expert, smoothed
  weightHist: { t: string; w: number }[] = []; // share of trust in the short memory expert, per day
  expertW = [0.5, 0.5]; // how much the forecast trusts each expert today
  day: RLS;
  wk: RLS;
  bias = new Map<string, { g: number; w: number; n: number; vg: number; vw: number }>();
  varLongG = 1; varShortG = 1; varLongW = 4; varShortW = 4;
  buckets = BUCKET_EDGES.map(() => ({ n: 0, hit: 0 }));
  daily: DayStat[] = [];
  misses: Miss[] = [];
  lastDate = "";
  lambdaFast = 0.99995; // about 20k samples, roughly a month for ~750 stocks
  lambdaBase = 0.999995; // about 200k samples, roughly a year of daily results for ~750 stocks
  lambdaNow = 0.999995;
  topShifts: { name: string; shift: number }[] = [];
  private pending = new Map<string, Pending[]>();
  private cur: DayStat | null = null;
  private ind: Map<string, ReturnType<typeof buildInd>>;
  private bench: { r1: number[]; r5: number[]; up: number[]; idx: Map<string, number> };
  private wAtStart: number[];
  private D: number;
  private gl: GlobalSeries[];

  constructor(private universe: Universe, benchmark: Bar[] | undefined, state?: ForecasterState, globals: GlobalSeries[] = []) {
    this.gl = globals;
    this.D = D0 + 2 * globals.length;
    const D = this.D;
    this.ind = new Map([...universe].map(([s, b]) => [s, buildInd(b)]));
    const bc = benchmark ? closes(benchmark) : [];
    const b200 = sma(bc, 200);
    this.bench = {
      r1: bc.map((c, i) => (i >= 1 ? (c / bc[i - 1] - 1) * 100 : NaN)),
      r5: bc.map((c, i) => (i >= 5 ? (c / bc[i - 5] - 1) * 100 : NaN)),
      up: bc.map((c, i) => (Number.isNaN(b200[i]) ? 0 : c >= b200[i] ? 1 : -1)),
      idx: new Map((benchmark ?? []).map((b, i) => [b.t, i])),
    };
    this.gap = new RLS(D);
    this.gapFast = new RLS(D);
    this.day = new RLS(D);
    this.wk = new RLS(D);
    if (state) this.load(state);
    this.wAtStart = Array.from(this.gap.w);
  }

  private load(s: ForecasterState) {
    this.gap = RLS.fromJSON(s.gap);
    if (s.gapFast) this.gapFast = RLS.fromJSON(s.gapFast);
    if (s.expertIc) this.expertIc = s.expertIc;
    if (s.weightHist) this.weightHist = s.weightHist;
    if (s.expertW) this.expertW = s.expertW;
    this.day = RLS.fromJSON(s.day);
    this.wk = RLS.fromJSON(s.wk);
    this.bias = new Map(Object.entries(s.bias));
    this.varLongG = s.varLongG; this.varShortG = s.varShortG; this.varLongW = s.varLongW; this.varShortW = s.varShortW;
    this.buckets = s.buckets;
    this.daily = s.daily;
    this.misses = s.misses;
    this.lastDate = s.lastDate;
    this.lambdaNow = s.lambdaNow;
    this.topShifts = s.topShifts;
  }

  save(): ForecasterState {
    return {
      gap: this.gap.toJSON(), gapFast: this.gapFast.toJSON(), expertIc: this.expertIc, expertW: this.expertW, weightHist: this.weightHist.slice(-900), day: this.day.toJSON(), wk: this.wk.toJSON(), bias: Object.fromEntries(this.bias), varLongG: this.varLongG, varShortG: this.varShortG,
      varLongW: this.varLongW, varShortW: this.varShortW, buckets: this.buckets, daily: this.daily.slice(-600), misses: this.misses.slice(-400),
      lastDate: this.lastDate, lambdaNow: this.lambdaNow, topShifts: this.topShifts,
    };
  }

  private features(sym: string, i: number, date: string): number[] | null {
    const x = this.ind.get(sym)!;
    const bi = this.bench.idx.get(date);
    if (bi === undefined || bi < 5) return null;
    const raw = [x.ret1[i], x.ret5[i], x.ret21[i], x.rsi[i], x.stretch[i], x.atrPct[i], x.lastGap[i], x.avgGap5[i], x.volSpike[i], x.off52[i], this.bench.r1[bi], this.bench.r5[bi], this.bench.up[bi]];
    if (raw.some((v) => !Number.isFinite(v))) return null;
    const scale = [2, 4, 8, 25, 2, 2, 1, 0.7, 1, 10, 1, 2, 1];
    const f = [1, ...raw.map((v, k) => Math.max(-4, Math.min(4, (v - (k === 3 ? 50 : 0)) / scale[k])))];
    // overnight global moves, and each one times this stock's own volatility so stocks can react differently
    for (const g of this.gl) {
      const v = Math.max(-4, Math.min(4, (g.ret.get(date) ?? 0) / 1.5));
      f.push(v, Math.max(-4, Math.min(4, v * f[6])));
    }
    return f.length === this.D ? f : null;
  }

  private sigma(sym: string, which: "g" | "w"): number {
    const b = this.bias.get(sym);
    const glob = which === "g" ? this.varLongG : this.varLongW;
    const own = b && b.n >= 20 ? (which === "g" ? b.vg : b.vw) : glob;
    return Math.sqrt(0.5 * glob + 0.5 * own);
  }

  /** Step 1 of every day: score matured forecasts, then learn from them. */
  observe(date: string) {
    this.cur = { t: date, n: 0, maeGap: 0, maeGapBase: 0, hitWeek: 0, nWeek: 0, maeWeek: 0, maeWeekBase: 0 };
    const gapBefore = Array.from(this.gap.w);
    const cohS: number[] = [], cohF: number[] = [], cohA: number[] = [];
    for (const [sym, queue] of this.pending) {
      const bars = this.universe.get(sym)!;
      const todayIdx = this.ind.get(sym)!.idxOf.get(date);
      if (todayIdx === undefined) continue;
      const keep: Pending[] = [];
      for (const p of queue) {
        const bs = this.bias.get(sym) ?? { g: 0, w: 0, n: 0, vg: 1, vw: 4 };
        if (todayIdx === p.i + 1) {
          const actual = Math.max(-GAP_CLIP, Math.min(GAP_CLIP, (bars[todayIdx].o / bars[p.i].c - 1) * 100));
          const err = actual - p.gap;
          if (!Number.isFinite(err)) continue;
          this.cur.n++;
          this.cur.maeGap += Math.abs(err);
          this.cur.maeGapBase += Math.abs(actual - 0);
          this.gap.update(p.x, actual, this.lambdaNow);
          this.gapFast.update(p.x, actual, this.lambdaFast);
          cohS.push(p.gapSlow); cohF.push(p.gapFast); cohA.push(actual);
          this.day.update(p.x, Math.max(-GAP_CLIP, Math.min(GAP_CLIP, (bars[todayIdx].c / bars[p.i].c - 1) * 100)), this.lambdaNow);
          bs.g = 0.95 * bs.g + 0.05 * (actual - (p.gap - bs.g));
          bs.vg = 0.97 * bs.vg + 0.03 * err * err;
          this.varLongG = 0.998 * this.varLongG + 0.002 * err * err;
          this.varShortG = 0.9 * this.varShortG + 0.1 * err * err;
          if (Math.abs(err) > 3 * p.sigG) this.misses.push({ date, symbol: sym, kind: "gap", predicted: p.gap, actual, reason: this.explain(sym, p.i, actual, "gap") });
        }
        if (todayIdx === p.i + 5) {
          const actual = Math.max(-R5_CLIP, Math.min(R5_CLIP, (bars[todayIdx].c / bars[p.i].c - 1) * 100));
          const err = actual - p.r5;
          this.cur.nWeek++;
          this.cur.maeWeek += Math.abs(err);
          this.cur.maeWeekBase += Math.abs(actual);
          const strong = Math.abs(p.r5 / p.sigW) >= 0.1;
          if (strong && actual !== 0) {
            const hit = Math.sign(actual) === Math.sign(p.r5);
            if (hit) this.cur.hitWeek++;
            this.buckets[p.hitBucket].n++;
            if (hit) this.buckets[p.hitBucket].hit++;
            if (!hit && Math.abs(p.r5 / p.sigW) > 0.8) this.misses.push({ date, symbol: sym, kind: "week", predicted: p.r5, actual, reason: this.explain(sym, p.i, actual, "week") });
          }
          this.wk.update(p.x, actual, this.lambdaNow);
          bs.w = 0.95 * bs.w + 0.05 * (actual - (p.r5 - bs.w));
          bs.vw = 0.97 * bs.vw + 0.03 * err * err;
          this.varLongW = 0.998 * this.varLongW + 0.002 * err * err;
          this.varShortW = 0.9 * this.varShortW + 0.1 * err * err;
          bs.n++;
        } else if (todayIdx < p.i + 5) keep.push(p);
        this.bias.set(sym, bs);
      }
      this.pending.set(sym, keep);
    }
    // learn which expert to trust: smooth each expert's daily rank skill, then shift weight toward the one doing better
    if (cohA.length >= 30) {
      const ics = [spearman(cohS, cohA), spearman(cohF, cohA)];
      this.expertIc = this.expertIc.map((v, k) => 0.92 * v + 0.08 * ics[k]);
      const ex = this.expertIc.map((v) => Math.exp(40 * v));
      const tot = ex[0] + ex[1];
      this.expertW = ex.map((v) => Math.min(0.9, Math.max(0.1, v / tot)));
      const t2 = this.expertW[0] + this.expertW[1];
      this.expertW = this.expertW.map((v) => v / t2);
    }
    // adaptive memory: if recent errors run well above the long run level, forget faster
    this.lambdaNow = this.varShortG > 1.6 * this.varLongG || this.varShortW > 1.6 * this.varLongW ? 0.99998 : this.lambdaBase;
    const d = FEATURE_NAMES.map((name, k) => ({ name, shift: this.gap.w[k] - gapBefore[k] }));
    if (this.cur.n) {
      this.cur.maeGap /= this.cur.n;
      this.cur.maeGapBase /= this.cur.n;
    }
    if (this.cur.nWeek) {
      this.cur.maeWeek /= this.cur.nWeek;
      this.cur.maeWeekBase /= this.cur.nWeek;
    }
    this.daily.push(this.cur);
    if (this.daily.length > 1200) this.daily.shift();
    this.topShifts = FEATURE_NAMES.map((name, k) => ({ name, shift: this.gap.w[k] - this.wAtStart[k] })).sort((a, b) => Math.abs(b.shift) - Math.abs(a.shift)).slice(0, 4);
    void d;
    this.weightHist.push({ t: date, w: this.expertW[1] });
    if (this.weightHist.length > 2000) this.weightHist.shift();
    this.lastDate = date;
  }

  /** Step 2 of every day: make tomorrow's forecasts and remember them so they can be scored later. */
  forecast(date: string, wantList = false): Forecast[] {
    const out: Forecast[] = [];
    for (const [sym, bars] of this.universe) {
      const ind = this.ind.get(sym)!;
      const i = ind.idxOf.get(date);
      if (i === undefined) continue;
      const x = this.features(sym, i, date);
      if (!x) continue;
      const bs = this.bias.get(sym) ?? { g: 0, w: 0, n: 0, vg: 1, vw: 4 };
      const gS = this.gap.predict(x), gF = this.gapFast.predict(x);
      const gap = Math.max(-GAP_CLIP, Math.min(GAP_CLIP, this.expertW[0] * gS + this.expertW[1] * gF + bs.g * 0.5));
      const r5 = Math.max(-R5_CLIP, Math.min(R5_CLIP, this.wk.predict(x) + bs.w * 0.5));
      const r1 = Math.max(-GAP_CLIP, Math.min(GAP_CLIP, this.day.predict(x)));
      if (![gap, r5, r1].every(Number.isFinite)) continue;
      const sigG = this.sigma(sym, "g");
      const sigW = this.sigma(sym, "w");
      const bucket = bucketOf(r5 / sigW);
      const q = this.pending.get(sym) ?? [];
      q.push({ i, date, x, gapSlow: gS, gapFast: gF, gap, r1, r5, sigG, sigW, hitBucket: bucket });
      this.pending.set(sym, q);
      if (!wantList) continue;
      const b = this.buckets[bucket];
      const c = bars[i].c;
      const a = ind.atrAbs[i];
      const entry = c * (1 + gap / 100);
      const stop = entry - 2.5 * a;
      const exp = r5;
      const risk = ((entry - stop) / entry) * 100;
      out.push({
        symbol: sym, asOf: date, close: c, gapPct: gap, gapBand: 1.28 * sigG, r1Pct: r1, r5Pct: r5, r5Band: 1.28 * sigW, probUp: normCdf(r5 / sigW),
        hitRate: b.n >= 30 ? b.hit / b.n : null, entry, stop, target: entry * (1 + Math.max(exp, 0) / 100), expProfitPct: exp, riskPct: risk, rewardRisk: risk > 0 ? exp / risk : 0,
      });
    }
    return out;
  }

  lookup(sym: string, date: string): Forecast | null {
    const q = this.pending.get(sym);
    const p = q?.[q.length - 1];
    if (!p || p.date !== date) return null;
    return { symbol: sym, asOf: date, close: 0, gapPct: p.gap, gapBand: 0, r1Pct: p.r1, r5Pct: p.r5, r5Band: 1.28 * p.sigW, probUp: normCdf(p.r5 / p.sigW), hitRate: null, entry: 0, stop: 0, target: 0, expProfitPct: p.r5, riskPct: 0, rewardRisk: 0 };
  }

  private explain(sym: string, i: number, actual: number, kind: "gap" | "week"): string {
    const x = this.ind.get(sym)!;
    const spike = x.volSpike[i];
    if (Math.abs(actual) > 8) return kind === "gap" ? "Large overnight gap, probably company news" : "Very large move, probably company news";
    if (Math.abs(this.bench.r1[this.bench.idx.get(this.universe.get(sym)![i].t) ?? 0] ?? 0) > 1.5) return "Whole market moved sharply";
    if (spike > 1.5) return "Heavy volume came in before the move";
    if (x.stretch[i] > 2) return "Stock was already stretched above its average";
    return "No clear cause, treated as noise";
  }

  /** Summary numbers for the dashboard and reports. */
  summary(lastDays = 250) {
    const d = this.daily.slice(-lastDays);
    const sum = (f: (s: DayStat) => number, w: (s: DayStat) => number) => {
      let a = 0, n = 0;
      for (const s of d) { a += f(s) * w(s); n += w(s); }
      return n ? a / n : NaN;
    };
    const wk = this.buckets.reduce((a, b) => ({ n: a.n + b.n, hit: a.hit + b.hit }), { n: 0, hit: 0 });
    const reasons = new Map<string, number>();
    for (const m of this.misses.slice(-200)) reasons.set(m.reason, (reasons.get(m.reason) ?? 0) + 1);
    return {
      gapMae: sum((s) => s.maeGap, (s) => s.n), gapMaeBaseline: sum((s) => s.maeGapBase, (s) => s.n),
      weekMae: sum((s) => s.maeWeek, (s) => s.nWeek), weekMaeBaseline: sum((s) => s.maeWeekBase, (s) => s.nWeek),
      expertNames: ["Long memory (about a year)", "Short memory (about a month)"], expertWeights: this.expertW, expertSkill: this.expertIc,
      weekHitRate: wk.n ? wk.hit / wk.n : NaN, weekSamples: wk.n, memory: this.lambdaNow < this.lambdaBase ? "short (adapting)" : "normal",
      buckets: this.buckets.map((b, k) => ({ upTo: BUCKET_EDGES[k], n: b.n, hit: b.n ? b.hit / b.n : null })),
      reasons: [...reasons.entries()].sort((a, b) => b[1] - a[1]), topShifts: this.topShifts,
    };
  }
}

function buildInd(b: Bar[]) {
  const c = closes(b);
  const a = atr(b, 14);
  const s20 = sma(c, 20);
  const r = rsi(c, 14);
  const hi = rollingMax(b.map((x) => x.h), 252);
  const vAvg = sma(b.map((x) => x.v), 20);
  const lastGap = b.map((x, i) => (i >= 1 ? (x.o / b[i - 1].c - 1) * 100 : NaN));
  const idxOf = new Map(b.map((x, i) => [x.t, i]));
  return {
    idxOf,
    ret1: c.map((x, i) => (i >= 1 ? (x / c[i - 1] - 1) * 100 : NaN)),
    ret5: c.map((x, i) => (i >= 5 ? (x / c[i - 5] - 1) * 100 : NaN)),
    ret21: c.map((x, i) => (i >= 21 ? (x / c[i - 21] - 1) * 100 : NaN)),
    rsi: r,
    stretch: c.map((x, i) => (a[i] > 0 ? (x - s20[i]) / a[i] : NaN)),
    atrPct: c.map((x, i) => (a[i] / x) * 100),
    atrAbs: a,
    lastGap,
    avgGap5: sma(lastGap.map((v) => (Number.isNaN(v) ? 0 : v)), 5),
    volSpike: b.map((x, i) => (vAvg[i] > 0 ? x.v / vAvg[i] - 1 : NaN)),
    off52: c.map((x, i) => (hi[i] > 0 ? (x / hi[i] - 1) * 100 : NaN)),
  };
}
