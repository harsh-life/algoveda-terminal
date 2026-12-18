import fs from "node:fs";
import path from "node:path";
import type { Decision, Params, StrategyDef } from "../types.js";
import { atr } from "../indicators.js";
import { atrLevels, isoWeekKey, num, perSymbol } from "./common.js";

/** Reads `date,symbol,score` produced by research_py/train_ml.py (out-of-sample by construction). */
export function loadScores(file: string): Map<string, Map<string, number>> {
  const f = path.resolve(file);
  if (!fs.existsSync(f)) throw new Error(`Score file not found: ${f}. Run: python research_py/train_ml.py`);
  const lines = fs.readFileSync(f, "utf8").trim().split(/\r?\n/);
  const h = lines[0].split(",");
  const di = h.indexOf("date");
  const si = h.indexOf("symbol");
  const vi = h.indexOf("score");
  if ([di, si, vi].some((x) => x < 0)) throw new Error(`${f}: expected columns date,symbol,score`);
  const byDate = new Map<string, Map<string, number>>();
  for (const line of lines.slice(1)) {
    const p = line.split(",");
    const sc = Number(p[vi]);
    if (!Number.isFinite(sc)) continue;
    let m = byDate.get(p[di]);
    if (!m) byDate.set(p[di], (m = new Map()));
    m.set(p[si], sc);
  }
  return byDate;
}

export const mlScores: StrategyDef = {
  name: "ml_scores",
  description: "Trade the top-N symbols by an external model score (e.g. research_py/train_ml.py), rebalanced weekly/monthly.",
  defaults: { file: "signals/ml_scores.csv", topN: 8, rebalance: "weekly", minScore: 0, atrN: 20, stopAtr: 4 },
  grid: { topN: [5, 8, 12], stopAtr: [3, 4, 5] },
  create(p: Params, universe) {
    const scores = loadScores(String(p.file));
    const ind = perSymbol(universe, (b) => atr(b, num(p, "atrN")));
    return {
      warmup: 0,
      onBar(ctx) {
        const today = scores.get(ctx.date);
        if (!today) return [];
        let isRebalance = false;
        for (const sym of ctx.symbols) {
          const i = ctx.idx(sym);
          if (i >= 1) {
            const s = ctx.series(sym);
            isRebalance = p.rebalance === "monthly" ? s[i].t.slice(0, 7) !== s[i - 1].t.slice(0, 7) : isoWeekKey(s[i].t) !== isoWeekKey(s[i - 1].t);
            break;
          }
        }
        if (!isRebalance) return [];
        const ranked = [...today.entries()].filter(([sym, sc]) => ctx.idx(sym) >= 0 && sc > num(p, "minScore")).sort((a, b) => b[1] - a[1]).slice(0, num(p, "topN"));
        const keep = new Set(ranked.map(([s]) => s));
        const out: Decision[] = [];
        for (const sym of ctx.symbols) if (ctx.position(sym) && !keep.has(sym)) out.push({ symbol: sym, want: "flat", reason: "score_dropped" });
        for (const [sym, sc] of ranked) {
          const i = ctx.idx(sym);
          out.push({ symbol: sym, want: "long", score: sc, ...atrLevels(ctx.series(sym)[i].c, ind.get(sym)![i], num(p, "stopAtr"), true), reason: "ml_top" });
        }
        return out;
      },
    };
  },
};
