// Pure, dependency-free market statistics. Every function is causal (uses only data up to the last element).
export type Bar = { date: string; open: number; high: number; low: number; close: number; volume: number };

export const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : NaN);
export function std(a: number[]): number {
  if (a.length < 2) return NaN;
  const m = mean(a);
  return Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / (a.length - 1));
}
export const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));

export function pctReturn(closes: number[], n: number): number | null {
  const i = closes.length - 1;
  return i >= n && closes[i - n] > 0 ? (closes[i] / closes[i - n] - 1) * 100 : null;
}
export function logReturns(closes: number[]): number[] {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) if (closes[i] > 0 && closes[i - 1] > 0) r.push(Math.log(closes[i] / closes[i - 1]));
  return r;
}
export function annualisedVol(closes: number[], n = 60): number | null {
  const r = logReturns(closes).slice(-n);
  return r.length >= Math.min(n, 20) ? std(r) * Math.sqrt(252) * 100 : null;
}
/** Beta of stock vs benchmark on date-aligned daily returns over the last n overlapping days. */
export function beta(stock: Bar[], bench: Bar[], n = 120): number | null {
  const bmap = new Map(bench.map((b) => [b.date, b.close]));
  const sr: number[] = [];
  const br: number[] = [];
  for (let i = 1; i < stock.length; i++) {
    const b0 = bmap.get(stock[i - 1].date);
    const b1 = bmap.get(stock[i].date);
    if (b0 && b1 && stock[i - 1].close > 0) {
      sr.push(stock[i].close / stock[i - 1].close - 1);
      br.push(b1 / b0 - 1);
    }
  }
  const s = sr.slice(-n);
  const b = br.slice(-n);
  if (s.length < 30) return null;
  const ms = mean(s);
  const mb = mean(b);
  let cov = 0;
  let varB = 0;
  for (let i = 0; i < s.length; i++) {
    cov += (s[i] - ms) * (b[i] - mb);
    varB += (b[i] - mb) ** 2;
  }
  return varB > 0 ? cov / varB : null;
}
export function maxDrawdownPct(closes: number[]): number {
  let peak = -Infinity;
  let worst = 0;
  for (const c of closes) {
    peak = Math.max(peak, c);
    worst = Math.min(worst, c / peak - 1);
  }
  return worst * 100;
}
export function currentDrawdownPct(closes: number[]): number {
  const peak = Math.max(...closes);
  return (closes[closes.length - 1] / peak - 1) * 100;
}
/** Annualised Sharpe/Sortino of daily simple returns vs a risk-free rate (India ~6.5%). */
export function sharpeSortino(closes: number[], rf = 0.065): { sharpe: number | null; sortino: number | null } {
  const r: number[] = [];
  for (let i = 1; i < closes.length; i++) r.push(closes[i] / closes[i - 1] - 1);
  if (r.length < 60) return { sharpe: null, sortino: null };
  const ex = r.map((x) => x - rf / 252);
  const sd = std(r);
  const dd = Math.sqrt(mean(ex.map((x) => Math.min(0, x) ** 2)));
  return { sharpe: sd > 0 ? (mean(ex) / sd) * Math.sqrt(252) : null, sortino: dd > 0 ? (mean(ex) / dd) * Math.sqrt(252) : null };
}
export function sma(v: number[], n: number): number | null {
  return v.length >= n ? mean(v.slice(-n)) : null;
}
export function atr(bars: Bar[], n = 14): number | null {
  if (bars.length < n + 1) return null;
  const tr = bars.map((b, i) => (i === 0 ? b.high - b.low : Math.max(b.high - b.low, Math.abs(b.high - bars[i - 1].close), Math.abs(b.low - bars[i - 1].close))));
  let a = mean(tr.slice(1, n + 1));
  for (let i = n + 1; i < tr.length; i++) a = (a * (n - 1) + tr[i]) / n;
  return a;
}
export function mfi(bars: Bar[], n = 14): number | null {
  if (bars.length < n + 1) return null;
  let pos = 0;
  let neg = 0;
  for (let i = bars.length - n; i < bars.length; i++) {
    const tp = (bars[i].high + bars[i].low + bars[i].close) / 3;
    const ptp = (bars[i - 1].high + bars[i - 1].low + bars[i - 1].close) / 3;
    const flow = tp * bars[i].volume;
    if (tp > ptp) pos += flow;
    else if (tp < ptp) neg += flow;
  }
  return neg === 0 ? (pos === 0 ? 50 : 100) : 100 - 100 / (1 + pos / neg);
}
/** Chaikin money flow: -1..1, buying vs selling pressure inside each bar's range. */
export function cmf(bars: Bar[], n = 20): number | null {
  if (bars.length < n) return null;
  let mfv = 0;
  let vol = 0;
  for (const b of bars.slice(-n)) {
    const range = b.high - b.low;
    mfv += (range > 0 ? ((b.close - b.low - (b.high - b.close)) / range) : 0) * b.volume;
    vol += b.volume;
  }
  return vol > 0 ? mfv / vol : null;
}
/** Bollinger bandwidth inside Keltner channel = volatility squeeze (coiled spring). */
export function squeeze(bars: Bar[], n = 20): { on: boolean; bandwidthPct: number } | null {
  if (bars.length < n + 15) return null;
  const closes = bars.map((b) => b.close);
  const w = closes.slice(-n);
  const m = mean(w);
  const sd = std(w);
  const a = atr(bars, 10);
  if (a === null || !(m > 0)) return null;
  const bbUp = m + 2 * sd;
  const bbLo = m - 2 * sd;
  const kUp = m + 1.5 * a;
  const kLo = m - 1.5 * a;
  return { on: bbUp < kUp && bbLo > kLo, bandwidthPct: ((bbUp - bbLo) / m) * 100 };
}
export function pivotLevels(prev: Bar): { pivot: number; r1: number; r2: number; s1: number; s2: number } {
  const p = (prev.high + prev.low + prev.close) / 3;
  return { pivot: p, r1: 2 * p - prev.low, s1: 2 * p - prev.high, r2: p + (prev.high - prev.low), s2: p - (prev.high - prev.low) };
}
/** Nearest swing-based support below / resistance above the current close (fractal pivots, clustered within 1.5%). */
export function supportResistance(bars: Bar[], lookback = 120, wing = 3): { support: number | null; resistance: number | null } {
  const w = bars.slice(-lookback);
  const close = w[w.length - 1]?.close;
  const highs: number[] = [];
  const lows: number[] = [];
  for (let i = wing; i < w.length - wing; i++) {
    const seg = w.slice(i - wing, i + wing + 1);
    if (w[i].high === Math.max(...seg.map((b) => b.high))) highs.push(w[i].high);
    if (w[i].low === Math.min(...seg.map((b) => b.low))) lows.push(w[i].low);
  }
  const res = highs.filter((h) => h > close * 1.003).sort((a, b) => a - b)[0] ?? null;
  const sup = lows.filter((l) => l < close * 0.997).sort((a, b) => b - a)[0] ?? null;
  return { support: sup, resistance: res };
}

export type Pattern = { name: string; tone: "bullish" | "bearish" | "neutral" };
/** Classic candlestick patterns on the last 1-3 bars. Context-free: treat as a prompt to look, not a signal. */
export function candlePatterns(bars: Bar[]): Pattern[] {
  const out: Pattern[] = [];
  if (bars.length < 4) return out;
  const [c2, c1, c0] = bars.slice(-3);
  const body = (b: Bar) => Math.abs(b.close - b.open);
  const range = (b: Bar) => b.high - b.low;
  const up = (b: Bar) => b.close > b.open;
  const avgBody = mean(bars.slice(-15).map(body)) || 1e-9;
  const downtrend = bars[bars.length - 6] && c0.close < bars[bars.length - 6].close;
  const uptrend = bars[bars.length - 6] && c0.close > bars[bars.length - 6].close;
  const lower = Math.min(c0.open, c0.close) - c0.low;
  const upper = c0.high - Math.max(c0.open, c0.close);
  if (range(c0) > 0 && body(c0) <= range(c0) * 0.1) out.push({ name: "Doji (indecision)", tone: "neutral" });
  if (downtrend && lower >= 2 * body(c0) && upper <= body(c0) * 0.5 && body(c0) > 0) out.push({ name: "Hammer", tone: "bullish" });
  if (uptrend && upper >= 2 * body(c0) && lower <= body(c0) * 0.5 && body(c0) > 0) out.push({ name: "Shooting star", tone: "bearish" });
  if (!up(c1) && up(c0) && c0.close >= c1.open && c0.open <= c1.close && body(c0) > body(c1)) out.push({ name: "Bullish engulfing", tone: "bullish" });
  if (up(c1) && !up(c0) && c0.open >= c1.close && c0.close <= c1.open && body(c0) > body(c1)) out.push({ name: "Bearish engulfing", tone: "bearish" });
  if (!up(c2) && body(c2) > avgBody && body(c1) < avgBody * 0.5 && up(c0) && c0.close > (c2.open + c2.close) / 2) out.push({ name: "Morning star", tone: "bullish" });
  if (up(c2) && body(c2) > avgBody && body(c1) < avgBody * 0.5 && !up(c0) && c0.close < (c2.open + c2.close) / 2) out.push({ name: "Evening star", tone: "bearish" });
  if (up(c2) && up(c1) && up(c0) && c1.close > c2.close && c0.close > c1.close && body(c0) > avgBody * 0.7) out.push({ name: "Three white soldiers", tone: "bullish" });
  if (!up(c2) && !up(c1) && !up(c0) && c1.close < c2.close && c0.close < c1.close && body(c0) > avgBody * 0.7) out.push({ name: "Three black crows", tone: "bearish" });
  if (c0.high < c1.high && c0.low > c1.low) out.push({ name: "Inside bar (compression)", tone: "neutral" });
  return out;
}
