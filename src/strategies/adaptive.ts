import type { Bar, Decision, Params, StrategyDef, StrategyInstance, Universe } from "../types.js";
import { adx, atr, rsi, sma, closes } from "../indicators.js";
import { Learner, loadLessons, DEFAULT_LEARNER } from "../learning.js";
import { num, perSymbol } from "./common.js";

/** Causal context labels for an entry at bar i. These are what the learner studies. */
export function entryContext(universe: Universe, benchmark?: Bar[]) {
  const ind = perSymbol(universe, (b) => {
    const c = closes(b);
    return { adx: adx(b, 14).adx, sma20: sma(c, 20), atr: atr(b, 14), rsi: rsi(c, 14), c };
  });
  const bc = benchmark ? closes(benchmark) : [];
  const bSma = benchmark ? sma(bc, 200) : [];
  const bIdx = new Map((benchmark ?? []).map((b, i) => [b.t, i]));
  return (sym: string, i: number, date: string): Record<string, string> => {
    const x = ind.get(sym)!;
    const tags: Record<string, string> = {};
    if (!Number.isNaN(x.adx[i])) tags.adx = x.adx[i] < 20 ? "weak" : x.adx[i] < 30 ? "mid" : "strong";
    if (!Number.isNaN(x.sma20[i]) && x.atr[i] > 0) {
      const ext = (x.c[i] - x.sma20[i]) / x.atr[i];
      tags.ext = ext < 0.5 ? "near" : ext < 2 ? "mid" : "extended";
    }
    if (!Number.isNaN(x.rsi[i])) tags.rsi = x.rsi[i] < 50 ? "weak" : x.rsi[i] < 70 ? "ok" : "hot";
    if (x.atr[i] > 0) {
      const a = x.atr[i] / x.c[i];
      tags.vol = a < 0.015 ? "calm" : a < 0.03 ? "normal" : "wild";
    }
    const bi = bIdx.get(date);
    if (bi !== undefined) {
      if (!Number.isNaN(bSma[bi])) tags.regime = bc[bi] >= bSma[bi] ? "up" : "down";
      if (bi >= 63 && i >= 63 && x.c[i - 63] > 0) tags.rs = x.c[i] / x.c[i - 63] - 1 > bc[bi] / bc[bi - 63] - 1 ? "leader" : "laggard";
    }
    return tags;
  };
}

/**
 * Wraps any strategy with the learner. Params: base=<strategy>, lessons=<file> (optional seed learned
 * from an EARLIER period only), b_<param>=<v> forwards overrides to the base strategy.
 */
export function buildAdaptive(resolve: (name: string) => StrategyDef): StrategyDef {
  return {
    name: "adaptive",
    description: "Wraps a base strategy with a learner that vetoes/sizes entries from its own closed-trade post-mortems.",
    defaults: { base: "trend_ensemble", lessons: "", minSamples: DEFAULT_LEARNER.minSamples, symbolLosses: DEFAULT_LEARNER.symbolLosses, cooldownDays: DEFAULT_LEARNER.cooldownDays, streakBelow: DEFAULT_LEARNER.streakBelow },
    create(p: Params, universe: Universe, benchmark?: Bar[]): StrategyInstance {
      const baseDef = resolve(String(p.base));
      const baseParams: Params = { ...baseDef.defaults };
      for (const [k, v] of Object.entries(p)) if (k.startsWith("b_")) baseParams[k.slice(2)] = v;
      const base = baseDef.create(baseParams, universe, benchmark);
      const ctxOf = entryContext(universe, benchmark);
      const learner = new Learner({ ...DEFAULT_LEARNER, minSamples: num(p, "minSamples"), symbolLosses: num(p, "symbolLosses"), cooldownDays: num(p, "cooldownDays"), streakBelow: num(p, "streakBelow") }, p.lessons ? loadLessons(String(p.lessons)) : undefined);
      return {
        warmup: base.warmup,
        learner,
        onBar(ctx) {
          learner.sync(ctx.closedTrades());
          const out: Decision[] = [];
          for (const d of base.onBar(ctx)) {
            if (d.want !== "long" || ctx.position(d.symbol)) {
              out.push(d);
              continue;
            }
            const i = ctx.idx(d.symbol);
            const tags = ctxOf(d.symbol, i, ctx.date);
            const a = learner.assess(d.symbol, ctx.date, tags);
            if (a.veto) continue;
            out.push({ ...d, tags, sizeMult: a.sizeMult });
          }
          return out;
        },
      } as StrategyInstance & { learner: Learner };
    },
  };
}
