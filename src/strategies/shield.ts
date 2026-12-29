// The low loss mix: a few momentum stocks, some gold, and the rest left in a liquid fund.
import type { Bar, Decision, Params, StrategyDef, Universe } from "../types.js";
import { closes, sma } from "../indicators.js";
import { num } from "./common.js";
import { nseMomentum } from "./nse_momentum.js";

export const GOLD = "GOLDBEES";

export const shield: StrategyDef = {
  name: "shield",
  description: "Low loss mix: momentum stocks (no new buys below the index's 200 day average), a gold fund, and the rest in a liquid fund.",
  defaults: { stockShare: 0.3, goldShare: 0.3, topN: 3, holdRank: 6, stopAtr: 2, regimeN: 200, rebalance: "monthly", short: 126, long: 252, skip: 0, wLowVol: 0, regime: false, atrN: 20, startOn: "" },
  grid: { stockShare: [0.2, 0.3, 0.4], goldShare: [0.2, 0.3], topN: [3, 6, 12] },
  validate: (p) => num(p, "stockShare") + num(p, "goldShare") <= 1 && num(p, "holdRank") >= num(p, "topN"),
  create(p: Params, universe: Universe, benchmark?: Bar[]) {
    // gold is bought on its own terms, so it must not compete in the stock ranking
    const stocks: Universe = new Map([...universe].filter(([s]) => s !== GOLD));
    const inner = nseMomentum.create(p, stocks, benchmark);
    const bc = benchmark ? closes(benchmark) : [];
    const average = benchmark ? sma(bc, num(p, "regimeN")) : [];
    const each = num(p, "stockShare") / num(p, "topN");
    return {
      warmup: inner.warmup,
      onBar(ctx) {
        const bi = ctx.benchIdx();
        const falling = bi >= 0 && bc[bi] < average[bi];
        const out: Decision[] = inner
          .onBar({ ...ctx, symbols: ctx.symbols.filter((s) => s !== GOLD) })
          .filter((d) => d.want === "flat" || !falling || ctx.position(d.symbol))
          .map((d) => (d.want === "long" ? { ...d, weight: each, fixedWeight: true } : d));
        const share = num(p, "goldShare");
        const held = ctx.position(GOLD);
        const bar = ctx.bar(GOLD);
        if (share > 0 && bar && !held) out.push({ symbol: GOLD, want: "long", score: 1e9, weight: share, fixedWeight: true, reason: "gold_share" });
        // gold has run far from its share: sell, and it is bought back at the right size next day
        else if (held && bar && Math.abs((held.qty * bar.c) / ctx.equity - share) > share / 4) out.push({ symbol: GOLD, want: "flat", reason: "rebalance" });
        return out;
      },
    };
  },
};
