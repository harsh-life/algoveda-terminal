import { covariance, mean, std } from "./util/stats.js";
import type { EquityPoint, Trade } from "./types.js";

export interface Metrics {
  startDate: string;
  endDate: string;
  years: number;
  startEquity: number;
  endEquity: number;
  totalReturnPct: number;
  cagrPct: number;
  annVolPct: number;
  sharpe: number;
  sortino: number;
  maxDrawdownPct: number;
  maxDrawdownDays: number;
  calmar: number;
  trades: number;
  winRatePct: number;
  avgWinPct: number;
  avgLossPct: number;
  profitFactor: number;
  expectancyPct: number;
  avgR: number | null;
  avgHoldDays: number;
  exposurePct: number;
  totalCosts: number;
  costDragPct: number;
  bestTradePct: number;
  worstTradePct: number;
  benchmark?: { totalReturnPct: number; cagrPct: number; alphaPct: number; beta: number; correlation: number; infoRatio: number };
}

export function dailyReturns(curve: { equity: number }[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < curve.length; i++) r.push(curve[i - 1].equity > 0 ? curve[i].equity / curve[i - 1].equity - 1 : 0);
  return r;
}

export function drawdownSeries(curve: { equity: number }[]): number[] {
  let peak = -Infinity;
  return curve.map((p) => {
    peak = Math.max(peak, p.equity);
    return peak > 0 ? p.equity / peak - 1 : 0;
  });
}

export function computeMetrics(curve: EquityPoint[], trades: Trade[], opts: { rf?: number; benchmark?: { t: string; equity: number }[]; totalCosts?: number } = {}): Metrics {
  const rf = opts.rf ?? 0.065;
  const n = curve.length;
  const startEquity = curve[0]?.equity ?? 0;
  const endEquity = curve[n - 1]?.equity ?? 0;
  const days = n > 1 ? (Date.parse(curve[n - 1].t) - Date.parse(curve[0].t)) / 86_400_000 : 0;
  const years = days / 365.25;
  const totalReturn = startEquity > 0 ? endEquity / startEquity - 1 : 0;
  const cagr = years > 0.05 && startEquity > 0 && endEquity > 0 ? (endEquity / startEquity) ** (1 / years) - 1 : totalReturn;

  const rets = dailyReturns(curve);
  const dailyRf = rf / 252;
  const vol = std(rets) * Math.sqrt(252);
  const excess = rets.map((r) => r - dailyRf);
  const sd = std(rets);
  const sharpe = sd > 0 ? (mean(excess) / sd) * Math.sqrt(252) : 0;
  const downside = Math.sqrt(mean(excess.map((x) => Math.min(0, x) ** 2)));
  const sortino = downside > 0 ? (mean(excess) / downside) * Math.sqrt(252) : 0;

  const dd = drawdownSeries(curve);
  const maxDD = dd.length ? Math.min(...dd) : 0;
  let longest = 0;
  let run = 0;
  for (const d of dd) {
    run = d < 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }

  const wins = trades.filter((t) => t.pnl > 0);
  const losses = trades.filter((t) => t.pnl <= 0);
  const grossWin = wins.reduce((s, t) => s + t.pnl, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.pnl, 0));
  const rs = trades.map((t) => t.rMultiple).filter((x): x is number => x !== undefined && Number.isFinite(x));
  const totalCosts = opts.totalCosts ?? trades.reduce((s, t) => s + t.costs, 0);

  const m: Metrics = {
    startDate: curve[0]?.t ?? "",
    endDate: curve[n - 1]?.t ?? "",
    years,
    startEquity,
    endEquity,
    totalReturnPct: totalReturn * 100,
    cagrPct: cagr * 100,
    annVolPct: (Number.isFinite(vol) ? vol : 0) * 100,
    sharpe,
    sortino,
    maxDrawdownPct: maxDD * 100,
    maxDrawdownDays: longest,
    calmar: maxDD < 0 ? cagr / Math.abs(maxDD) : 0,
    trades: trades.length,
    winRatePct: trades.length ? (wins.length / trades.length) * 100 : 0,
    avgWinPct: wins.length ? mean(wins.map((t) => t.pnlPct)) * 100 : 0,
    avgLossPct: losses.length ? mean(losses.map((t) => t.pnlPct)) * 100 : 0,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? Infinity : 0,
    expectancyPct: trades.length ? mean(trades.map((t) => t.pnlPct)) * 100 : 0,
    avgR: rs.length ? mean(rs) : null,
    avgHoldDays: trades.length ? mean(trades.map((t) => t.holdDays)) : 0,
    exposurePct: n ? mean(curve.map((p) => p.exposure)) * 100 : 0,
    totalCosts,
    costDragPct: startEquity > 0 ? (totalCosts / startEquity) * 100 : 0,
    bestTradePct: trades.length ? Math.max(...trades.map((t) => t.pnlPct)) * 100 : 0,
    worstTradePct: trades.length ? Math.min(...trades.map((t) => t.pnlPct)) * 100 : 0,
  };

  if (opts.benchmark && opts.benchmark.length > 2) {
    const bmap = new Map(opts.benchmark.map((b) => [b.t, b.equity]));
    const sr: number[] = [];
    const br: number[] = [];
    for (let i = 1; i < curve.length; i++) {
      const b0 = bmap.get(curve[i - 1].t);
      const b1 = bmap.get(curve[i].t);
      if (b0 && b1 && curve[i - 1].equity > 0) {
        sr.push(curve[i].equity / curve[i - 1].equity - 1);
        br.push(b1 / b0 - 1);
      }
    }
    if (sr.length > 20) {
      const varB = std(br) ** 2;
      const beta = varB > 0 ? covariance(sr, br) / varB : 0;
      const alphaDaily = mean(sr) - dailyRf - beta * (mean(br) - dailyRf);
      const bFirst = opts.benchmark[0].equity;
      const bLast = opts.benchmark[opts.benchmark.length - 1].equity;
      const bTotal = bLast / bFirst - 1;
      const bCagr = years > 0.05 ? (bLast / bFirst) ** (1 / years) - 1 : bTotal;
      const active = sr.map((x, i) => x - br[i]);
      m.benchmark = {
        totalReturnPct: bTotal * 100,
        cagrPct: bCagr * 100,
        alphaPct: alphaDaily * 252 * 100,
        beta,
        correlation: std(sr) > 0 && std(br) > 0 ? covariance(sr, br) / (std(sr) * std(br)) : 0,
        infoRatio: std(active) > 0 ? (mean(active) / std(active)) * Math.sqrt(252) : 0,
      };
    }
  }
  return m;
}

/** Calendar-month returns as { "2023-01": 0.034, ... } */
export function monthlyReturns(curve: { t: string; equity: number }[]): Record<string, number> {
  const out: Record<string, number> = {};
  let prevEnd = curve[0]?.equity ?? 0;
  let curMonth = curve[0]?.t.slice(0, 7);
  let lastEq = prevEnd;
  for (const p of curve) {
    const m = p.t.slice(0, 7);
    if (m !== curMonth) {
      out[curMonth!] = prevEnd > 0 ? lastEq / prevEnd - 1 : 0;
      prevEnd = lastEq;
      curMonth = m;
    }
    lastEq = p.equity;
  }
  if (curMonth) out[curMonth] = prevEnd > 0 ? lastEq / prevEnd - 1 : 0;
  return out;
}
