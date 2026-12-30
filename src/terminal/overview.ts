// The dashboard's front page: practice money, waiting orders, market state and warnings in one place.
import fs from "node:fs";
import { holder } from "../jobs/lock.js";
import { readBars } from "../data/store.js";
import { closes, sma } from "../indicators.js";
import type { Bar } from "../types.js";
import { liveNews } from "./live_news.js";
import { combine, score } from "./scoreboard.js";
import { BENCH, dataDir } from "./market.js";

const read = (f: string) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

// the gold fund is kept with the other history files, not with the stock prices
const barsFor = (symbol: string): Bar[] => readBars(symbol, dataDir()) ?? readBars(symbol, "data_history") ?? [];

function market() {
  const bars = barsFor(BENCH);
  if (bars.length < 201) return null;
  const c = closes(bars);
  const i = c.length - 1;
  const avg = sma(c, 200)[i];
  return { asOf: bars[i].t, close: c[i], day: (c[i] / c[i - 1] - 1) * 100, vsAvg: (c[i] / avg - 1) * 100 };
}

type Position = { symbol: string; qty: number; entryPrice: number };
type Pending = { symbol: string; side: string; qty: number; decidedOn: string };

function sessions() {
  const nifty = barsFor(BENCH);
  const files = fs.existsSync("state") ? fs.readdirSync("state").filter((f) => /^paper_(?!demo).+\.json$/.test(f)) : [];
  const all = files.flatMap((f) => {
    const s = read(`state/${f}`);
    return s?.state?.equityCurve?.length ? [s] : [];
  });
  // split-1, split-2 ... are parts of one strategy and are shown and judged as one
  const groups = new Map<string, typeof all>();
  for (const s of all) {
    const name = String(s.name).replace(/-\d$/, "");
    groups.set(name, [...(groups.get(name) ?? []), s]);
  }
  return [...groups].flatMap(([name, parts]) => {
    const curve = combine(parts.map((s) => s.state.equityCurve as { t: string; equity: number }[]));
    if (!curve.length) return [];
    const start = curve[0].equity;
    const equity = curve[curve.length - 1].equity;
    let peak = start, worst = 0;
    for (const p of curve) { peak = Math.max(peak, p.equity); worst = Math.min(worst, (p.equity / peak - 1) * 100); }
    const startedOn = curve[0].t, lastDate = curve[curve.length - 1].t;
    const from = nifty.filter((b) => b.t <= startedOn).at(-1)?.c;
    const to = nifty.filter((b) => b.t <= lastDate).at(-1)?.c;
    const positions = parts.flatMap((s) => Object.values(s.state.positions as Record<string, Position>)).map((p) => {
      const price = barsFor(p.symbol).at(-1)?.c ?? p.entryPrice;
      return { symbol: p.symbol, qty: p.qty, bought: p.entryPrice, price, gain: (price - p.entryPrice) * p.qty, gainPct: (price / p.entryPrice - 1) * 100 };
    });
    const pending = parts.flatMap((s) => (s.state.pending as Pending[]).map((o) => {
      const price = barsFor(o.symbol).at(-1)?.c ?? null;
      const qty = o.side === "buy" ? o.qty : (s.state.positions[o.symbol]?.qty ?? 0);
      return { symbol: o.symbol, side: o.side, qty, price, value: price == null ? null : price * qty, decidedOn: o.decidedOn };
    }));
    const ret = (equity / start - 1) * 100, niftyRet = from && to ? (to / from - 1) * 100 : null;
    return [{
      curve: curve.slice(-250).map((x) => [x.t, Math.round(x.equity)]),
      name, startedOn, lastDate, start, equity, ret, nifty: niftyRet, worst,
      score: score(curve.length - 1, ret, niftyRet, worst),
      cash: parts.reduce((sum, s) => sum + (s.state.cash as number), 0), trades: parts.reduce((sum, s) => sum + (s.state.trades.length as number), 0), positions, pending,
    }];
  });
}

const ORDER = ["model", "split", "stocks", "mix"];
const rank = (n: string) => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length);

export function overview() {
  // the GPU model's weekly lists, scored by research_py/quant/weekly_picks.py
  const model = read("state/model_session.json");
  const all = model ? [...sessions(), { ...model, score: score(Math.max(0, model.days - 1), model.ret, model.nifty, model.worst) }] : sessions();
  const list = all.sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  const news = liveNews();
  const mine = new Set(news.held);
  const evening = read("state/evening.json");
  return {
    market: market(),
    sessions: list,
    warnings: news.filings.filter((f) => f.kind.startsWith("Warning") && mine.has(f.symbol)).map((f) => ({ symbol: f.symbol, kind: f.kind, text: f.text })),
    mood: news.market,
    eveningSince: holder("state/evening.lock")?.since ?? null,
    evening: evening ? { at: evening.finishedAt as string, failed: (evening.steps as { name: string; ok: boolean }[]).filter((s) => !s.ok).map((s) => s.name) } : null,
    scorecard: read("config/scorecard.json"),
  };
}
