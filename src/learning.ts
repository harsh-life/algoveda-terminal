import fs from "node:fs";
import path from "node:path";
import type { Trade } from "./types.js";

/**
 * Post-mortem learner. Every closed trade carries the market context it was entered in (tags).
 * The learner keeps running outcome statistics (in R-multiples) per context bucket and uses them to
 *   - VETO entries whose context has been proven to lose (needs real evidence, not a hunch),
 *   - SIZE entries by learned confidence,
 *   - COOL DOWN symbols that keep stopping us out,
 *   - SHRINK risk during a losing streak.
 * It only ever sees trades that have already closed, so it is causal in backtests and live.
 */
export interface BucketStat { n: number; sum: number; sumSq: number }
export type Lessons = Record<string, BucketStat>;

export interface LearnerConfig {
  minSamples: number; // closed trades a bucket needs before it can veto
  vetoZ: number; // veto when mean + vetoZ*stderr < vetoBelow
  vetoBelow: number; // in R
  prior: number; // shrinkage pseudo-count toward 0R
  boost: number; // sizeMult = 1 + boost * expectancy (clamped)
  symbolLosses: number; // consecutive losses on a symbol that trigger a cooldown
  cooldownDays: number;
  streakWindow: number; // recent trades examined for the losing-streak brake
  streakBelow: number; // mean R below this => halve risk
}
export const DEFAULT_LEARNER: LearnerConfig = { minSamples: 25, vetoZ: 1, vetoBelow: 0, prior: 10, boost: 0.8, symbolLosses: 1_000_000, cooldownDays: 60, streakWindow: 12, streakBelow: -1_000_000 };
// symbolLosses (e.g. 2) and streakBelow (e.g. -0.25) enable the symbol-cooldown and losing-streak brakes. OFF by default:
// an ablation on 2016-2026 showed each cost ~2% CAGR for trend following (stopped-out names often resume trending).

/** Outcome in R; winsorised so a single freak trade can't dominate a bucket. */
export function outcomeR(t: Trade): number {
  const r = t.rMultiple !== undefined && Number.isFinite(t.rMultiple) ? t.rMultiple : t.pnlPct / 0.06;
  return Math.max(-3, Math.min(6, r));
}

export interface Assessment {
  veto: boolean;
  reasons: string[];
  expectancy: number;
  sizeMult: number;
}

export class Learner {
  lessons: Lessons = {};
  private seen = 0;
  private recent: number[] = [];
  private symLoss = new Map<string, { losses: number; lastExit: string }>();
  vetoes = 0;
  assessed = 0;

  constructor(readonly cfg: LearnerConfig = DEFAULT_LEARNER, seed?: Lessons) {
    if (seed) for (const [k, v] of Object.entries(seed)) this.lessons[k] = { ...v };
  }

  /** Ingest newly closed trades (the array is append-only, so this is incremental and idempotent). */
  sync(trades: readonly Trade[]) {
    for (; this.seen < trades.length; this.seen++) {
      const t = trades[this.seen];
      const r = outcomeR(t);
      for (const [k, v] of Object.entries(t.tags ?? {})) {
        const key = `${k}=${v}`;
        const b = (this.lessons[key] ??= { n: 0, sum: 0, sumSq: 0 });
        b.n++;
        b.sum += r;
        b.sumSq += r * r;
      }
      this.recent.push(r);
      if (this.recent.length > this.cfg.streakWindow) this.recent.shift();
      const s = this.symLoss.get(t.symbol) ?? { losses: 0, lastExit: t.exitDate };
      s.losses = t.pnl < 0 ? s.losses + 1 : 0;
      s.lastExit = t.exitDate;
      this.symLoss.set(t.symbol, s);
    }
  }

  static stats(b: BucketStat) {
    const mean = b.n ? b.sum / b.n : 0;
    const varr = b.n > 1 ? Math.max(0, (b.sumSq - b.n * mean * mean) / (b.n - 1)) : 1;
    return { n: b.n, mean, se: b.n ? Math.sqrt(varr / b.n) : Infinity };
  }

  assess(symbol: string, date: string, tags: Record<string, string>): Assessment {
    this.assessed++;
    const reasons: string[] = [];
    let veto = false;
    const shrunk: number[] = [];
    for (const [k, v] of Object.entries(tags)) {
      const b = this.lessons[`${k}=${v}`];
      if (!b) continue;
      const { n, mean, se } = Learner.stats(b);
      if (n >= this.cfg.minSamples && mean + this.cfg.vetoZ * se < this.cfg.vetoBelow) {
        veto = true;
        reasons.push(`${k}=${v} loses (n=${n}, ${mean.toFixed(2)}R ± ${se.toFixed(2)})`);
      }
      if (n >= 10) shrunk.push(b.sum / (n + this.cfg.prior));
    }
    const s = this.symLoss.get(symbol);
    if (s && s.losses >= this.cfg.symbolLosses && (Date.parse(date) - Date.parse(s.lastExit)) / 86_400_000 < this.cfg.cooldownDays) {
      veto = true;
      reasons.push(`${symbol}: ${s.losses} losses in a row, cooling down`);
    }
    const expectancy = shrunk.length ? shrunk.reduce((a, b) => a + b, 0) / shrunk.length : 0;
    let sizeMult = Math.max(0.5, Math.min(1.5, 1 + this.cfg.boost * expectancy));
    if (this.recent.length >= this.cfg.streakWindow && this.recent.reduce((a, b) => a + b, 0) / this.recent.length < this.cfg.streakBelow) {
      sizeMult *= 0.5;
      reasons.push("losing streak: risk halved");
    }
    if (veto) this.vetoes++;
    return { veto, reasons, expectancy, sizeMult };
  }

  report(): string {
    const rows = Object.entries(this.lessons)
      .map(([k, b]) => ({ k, ...Learner.stats(b) }))
      .filter((r) => r.n >= 5)
      .sort((a, b) => a.mean - b.mean);
    const lines = [`${"context".padEnd(18)}${"trades".padStart(7)}${"avg R".padStart(8)}${"± se".padStart(7)}  verdict`];
    for (const r of rows) {
      const bad = r.n >= this.cfg.minSamples && r.mean + this.cfg.vetoZ * r.se < this.cfg.vetoBelow;
      const good = r.n >= this.cfg.minSamples && r.mean - r.se > 0.1;
      lines.push(`${r.k.padEnd(18)}${String(r.n).padStart(7)}${r.mean.toFixed(2).padStart(8)}${r.se.toFixed(2).padStart(7)}  ${bad ? "AVOID (proven loser)" : good ? "favour" : r.n < this.cfg.minSamples ? "not enough evidence yet" : "neutral"}`);
    }
    return lines.join("\n");
  }
}

export function saveLessons(file: string, l: Learner) {
  fs.mkdirSync(path.dirname(path.resolve(file)), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ version: 1, lessons: l.lessons }, null, 1));
}
export function loadLessons(file: string): Lessons {
  const f = path.resolve(file);
  if (!fs.existsSync(f)) throw new Error(`Lessons file not found: ${f}. Create it with: learn --strategy S --to YYYY-MM-DD`);
  return (JSON.parse(fs.readFileSync(f, "utf8")) as { lessons: Lessons }).lessons;
}
