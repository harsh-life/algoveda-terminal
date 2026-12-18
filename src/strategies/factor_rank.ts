import type { Bar, Decision, Params, StrategyDef, Universe } from "../types.js";
import { atr, closes, cmf, realisedVol, rollingMax, sma, trendConsistency, highs } from "../indicators.js";
import { atrLevels, isoWeekKey, num, perSymbol } from "./common.js";

const flag = (p: Params, k: string) => p[k] === true || p[k] === "true" || p[k] === 1;

/**
 * Multi-factor cross-sectional ranking. Each factor is turned into a cross-sectional percentile on the
 * rebalance day, then blended with the weights below:
 *   momentum   12-1 month return, optionally volatility-adjusted        (Jegadeesh-Titman)
 *   nearHigh   closeness to the 52-week high                            (George-Hwang)
 *   trend      share of recent days above the 50d SMA (consistency)
 *   lowVol     calm stocks rank higher (low-volatility anomaly)
 *   flow       Chaikin money flow (accumulation vs distribution)
 * Rank "buffer": current holdings are kept while still inside the top `holdRank`, which cuts turnover (costs).
 */
export const factorRank: StrategyDef = {
  name: "factor_rank",
  description: "Multi-factor ranking (momentum, 52w-high, trend consistency, low-vol, money flow) with a rank buffer, trend gate and optional market-regime gate.",
  defaults: {
    lookback: 252, skip: 21, volAdjust: true,
    wMom: 0.35, wHigh: 0.2, wTrend: 0.2, wLowVol: 0.15, wFlow: 0.1,
    topN: 15, holdRank: 30, rebalance: "monthly",
    trendN: 100, nearHigh: 0.7, regime: false, regimeN: 200,
    atrN: 20, stopAtr: 4, maxVol: 0,
  },
  grid: { topN: [10, 15, 20], holdRank: [20, 30, 45], wMom: [0.2, 0.35, 0.5], stopAtr: [3, 4, 5] },
  validate: (p) => num(p, "holdRank") >= num(p, "topN"),
  create(p: Params, universe: Universe, benchmark?: Bar[]) {
    const ind = perSymbol(universe, (b) => {
      const c = closes(b);
      return { c, t: sma(c, num(p, "trendN")), hi52: rollingMax(highs(b), 252), vol: realisedVol(c, 60), tc: trendConsistency(c, 50, 60), flow: cmf(b, 60), a: atr(b, num(p, "atrN")) };
    });
    const bc = benchmark ? closes(benchmark) : [];
    const bSma = benchmark ? sma(bc, num(p, "regimeN")) : [];
    return {
      warmup: Math.max(num(p, "lookback"), 252),
      onBar(ctx) {
        let isRebalance = false;
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i >= 1) {
            const s = ctx.series(sym);
            isRebalance = p.rebalance === "weekly" ? isoWeekKey(s[i].t) !== isoWeekKey(s[i - 1].t) : s[i].t.slice(0, 7) !== s[i - 1].t.slice(0, 7);
            break;
          }
        }
        if (!isRebalance) return [];

        // market-regime gate: when the benchmark is below its long MA, hold no new stocks and liquidate to cash
        if (flag(p, "regime") && benchmark) {
          const bi = ctx.benchIdx();
          if (bi >= 0 && !Number.isNaN(bSma[bi]) && bc[bi] < bSma[bi]) {
            return ctx.symbols.filter((s) => ctx.position(s)).map((s) => ({ symbol: s, want: "flat" as const, reason: "regime_off" }));
          }
        }

        type Row = { sym: string; mom: number; high: number; trend: number; lowvol: number; flow: number; c: number; a: number };
        const rows: Row[] = [];
        const lb = num(p, "lookback");
        const sk = num(p, "skip");
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          const x = ind.get(sym)!;
          if (i < lb || Number.isNaN(x.t[i]) || Number.isNaN(x.hi52[i]) || Number.isNaN(x.vol[i]) || Number.isNaN(x.tc[i]) || Number.isNaN(x.flow[i])) continue;
          if (!(x.c[i - lb] > 0)) continue;
          const ret = x.c[i - sk] / x.c[i - lb] - 1;
          const proximity = x.c[i] / x.hi52[i];
          const eligible = x.c[i] > x.t[i] && ret > 0 && proximity >= num(p, "nearHigh") && (num(p, "maxVol") <= 0 || x.vol[i] <= num(p, "maxVol"));
          if (!eligible && !ctx.position(sym)) continue;
          rows.push({ sym, mom: flag(p, "volAdjust") && x.vol[i] > 0 ? ret / x.vol[i] : ret, high: proximity, trend: x.tc[i], lowvol: -x.vol[i], flow: x.flow[i], c: x.c[i], a: x.a[i] });
        }
        if (rows.length < 5) return ctx.symbols.filter((s) => ctx.position(s)).map((s) => ({ symbol: s, want: "flat" as const, reason: "thin_universe" }));

        const pct = (key: keyof Row) => {
          const order = [...rows].sort((a, b) => (a[key] as number) - (b[key] as number));
          const m = new Map<string, number>();
          order.forEach((r, k) => m.set(r.sym, k / (order.length - 1)));
          return m;
        };
        const fm = pct("mom"), fh = pct("high"), ft = pct("trend"), fl = pct("lowvol"), ff = pct("flow");
        const wsum = num(p, "wMom") + num(p, "wHigh") + num(p, "wTrend") + num(p, "wLowVol") + num(p, "wFlow") || 1;
        const scored = rows
          .map((r) => ({ r, score: (num(p, "wMom") * fm.get(r.sym)! + num(p, "wHigh") * fh.get(r.sym)! + num(p, "wTrend") * ft.get(r.sym)! + num(p, "wLowVol") * fl.get(r.sym)! + num(p, "wFlow") * ff.get(r.sym)!) / wsum }))
          .sort((a, b) => b.score - a.score);

        const topN = num(p, "topN");
        const holdRank = num(p, "holdRank");
        const rankOf = new Map(scored.map((s, k) => [s.r.sym, k]));
        const keep = new Set<string>();
        // holdings survive while inside the buffer AND still pass the trend gate
        for (const sym of ctx.symbols) {
          if (!ctx.position(sym)) continue;
          const k = rankOf.get(sym);
          const x = ind.get(sym)!;
          const i = ctx.idx(sym);
          if (k !== undefined && k < holdRank && i >= 0 && x.c[i] > x.t[i]) keep.add(sym);
        }
        for (const s of scored) {
          if (keep.size >= topN) break;
          const x = ind.get(s.r.sym)!;
          const i = ctx.idx(s.r.sym);
          if (i >= 0 && x.c[i] > x.t[i] && x.c[i] / x.hi52[i] >= num(p, "nearHigh") && !keep.has(s.r.sym)) keep.add(s.r.sym);
        }
        const out: Decision[] = [];
        for (const sym of ctx.symbols) if (ctx.position(sym) && !keep.has(sym)) out.push({ symbol: sym, want: "flat", reason: "rank_dropped" });
        for (const s of scored) if (keep.has(s.r.sym)) out.push({ symbol: s.r.sym, want: "long", score: s.score, ...atrLevels(s.r.c, s.r.a, num(p, "stopAtr"), true), reason: "factor_top" });
        return out;
      },
    };
  },
};
