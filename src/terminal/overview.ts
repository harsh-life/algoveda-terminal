// The dashboard's front page: practice money, waiting orders, market state and warnings in one place.
import fs from "node:fs";
import { readBars } from "../data/store.js";
import { closes, sma } from "../indicators.js";
import type { Bar } from "../types.js";
import { liveNews } from "./live_news.js";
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

function sessions() {
  const nifty = barsFor(BENCH);
  const files = fs.existsSync("state") ? fs.readdirSync("state").filter((f) => /^paper_(?!demo).+\.json$/.test(f)) : [];
  return files.flatMap((f) => {
    const s = read(`state/${f}`);
    const curve: { t: string; equity: number }[] = s?.state?.equityCurve ?? [];
    if (!curve.length) return [];
    const start = curve[0].equity;
    const equity = curve[curve.length - 1].equity;
    let peak = start, worst = 0;
    for (const p of curve) { peak = Math.max(peak, p.equity); worst = Math.min(worst, (p.equity / peak - 1) * 100); }
    const from = nifty.filter((b) => b.t <= s.startedOn).at(-1)?.c;
    const to = nifty.filter((b) => b.t <= s.state.lastDate).at(-1)?.c;
    const positions = Object.values(s.state.positions as Record<string, { symbol: string; qty: number; entryPrice: number }>).map((p) => {
      const price = barsFor(p.symbol).at(-1)?.c ?? p.entryPrice;
      return { symbol: p.symbol, qty: p.qty, bought: p.entryPrice, price, gain: (price - p.entryPrice) * p.qty, gainPct: (price / p.entryPrice - 1) * 100 };
    });
    const pending = (s.state.pending as { symbol: string; side: string; qty: number; decidedOn: string }[]).map((o) => {
      const price = barsFor(o.symbol).at(-1)?.c ?? null;
      const qty = o.side === "buy" ? o.qty : (s.state.positions[o.symbol]?.qty ?? 0);
      return { symbol: o.symbol, side: o.side, qty, price, value: price == null ? null : price * qty, decidedOn: o.decidedOn };
    });
    return [{
      curve: curve.slice(-250).map((x) => [x.t, Math.round(x.equity)]),
      name: s.name as string, startedOn: s.startedOn as string, lastDate: s.state.lastDate as string,
      start, equity, ret: (equity / start - 1) * 100, nifty: from && to ? (to / from - 1) * 100 : null,
      worst, cash: s.state.cash as number, trades: s.state.trades.length as number, positions, pending,
    }];
  });
}

const ORDER = ["stocks", "mix"];
const rank = (n: string) => (ORDER.includes(n) ? ORDER.indexOf(n) : ORDER.length);

export function overview() {
  const list = sessions().sort((a, b) => rank(a.name) - rank(b.name) || a.name.localeCompare(b.name));
  const news = liveNews();
  const mine = new Set(news.held);
  const evening = read("state/evening.json");
  return {
    market: market(),
    sessions: list,
    warnings: news.filings.filter((f) => f.kind.startsWith("Warning") && mine.has(f.symbol)).map((f) => ({ symbol: f.symbol, kind: f.kind, text: f.text })),
    mood: news.market,
    evening: evening ? { at: evening.finishedAt as string, failed: (evening.steps as { name: string; ok: boolean }[]).filter((s) => !s.ok).map((s) => s.name) } : null,
    scorecard: read("config/scorecard.json"),
  };
}
