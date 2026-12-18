import type { BacktestResult } from "./runner.js";

interface Bucket { n: number; pnl: number; wins: number; costs: number; sumPct: number; sumHold: number }
const empty = (): Bucket => ({ n: 0, pnl: 0, wins: 0, costs: 0, sumPct: 0, sumHold: 0 });

function groupBy(r: BacktestResult, key: (t: BacktestResult["trades"][number]) => string): Map<string, Bucket> {
  const m = new Map<string, Bucket>();
  for (const t of r.trades) {
    const k = key(t);
    const b = m.get(k) ?? empty();
    b.n++; b.pnl += t.pnl; b.costs += t.costs; b.sumPct += t.pnlPct; b.sumHold += t.holdDays;
    if (t.pnl > 0) b.wins++;
    m.set(k, b);
  }
  return m;
}

function table(title: string, m: Map<string, Bucket>, sort: "key" | "pnl" = "key", limit = 40): string {
  const rows = [...m.entries()].sort((a, b) => (sort === "pnl" ? b[1].pnl - a[1].pnl : a[0] < b[0] ? -1 : 1)).slice(0, limit);
  const lines = [`\n${title}`, `${"".padEnd(18)}${"trades".padStart(7)}${"win%".padStart(6)}${"avg%".padStart(8)}${"hold".padStart(6)}${"net P&L".padStart(13)}${"costs".padStart(11)}`];
  for (const [k, b] of rows) lines.push(`${k.padEnd(18)}${String(b.n).padStart(7)}${(b.wins / b.n * 100).toFixed(0).padStart(6)}${(b.sumPct / b.n * 100).toFixed(2).padStart(8)}${(b.sumHold / b.n).toFixed(0).padStart(6)}${Math.round(b.pnl).toLocaleString("en-IN").padStart(13)}${Math.round(b.costs).toLocaleString("en-IN").padStart(11)}`);
  return lines.join("\n");
}

/** Where does the money come from, and where does it leak? */
export function analyzeResult(r: BacktestResult): string {
  const gross = r.trades.reduce((s, t) => s + t.pnl + t.costs, 0);
  const net = r.trades.reduce((s, t) => s + t.pnl, 0);
  const costs = r.trades.reduce((s, t) => s + t.costs, 0);
  const rs = r.trades.map((t) => t.rMultiple).filter((x): x is number => x !== undefined);
  const sortedPnl = [...r.trades].sort((a, b) => b.pnl - a.pnl);
  const top10 = sortedPnl.slice(0, Math.max(1, Math.round(r.trades.length * 0.1))).reduce((s, t) => s + t.pnl, 0);
  const out = [
    `GROSS P&L ${Math.round(gross).toLocaleString("en-IN")}  -  COSTS ${Math.round(costs).toLocaleString("en-IN")}  =  NET ${Math.round(net).toLocaleString("en-IN")}   (costs eat ${gross > 0 ? ((costs / gross) * 100).toFixed(0) : "n/a"}% of gross profit)`,
    `Best 10% of trades contribute ${net !== 0 ? ((top10 / net) * 100).toFixed(0) : "n/a"}% of net P&L  (trend systems live on a few big winners - cut them and the edge vanishes)`,
    rs.length ? `R-multiples: avg ${(rs.reduce((a, b) => a + b, 0) / rs.length).toFixed(2)}, share of trades > +2R: ${((rs.filter((x) => x > 2).length / rs.length) * 100).toFixed(0)}%, < -1R: ${((rs.filter((x) => x < -1).length / rs.length) * 100).toFixed(0)}%` : "",
    table("BY EXIT REASON", groupBy(r, (t) => t.exitReason.replace(/=\d+/, "")), "pnl"),
    table("BY EXIT YEAR", groupBy(r, (t) => t.exitDate.slice(0, 4))),
    table("BY HOLDING PERIOD", groupBy(r, (t) => (t.holdDays <= 5 ? "1) <=5d" : t.holdDays <= 20 ? "2) 6-20d" : t.holdDays <= 60 ? "3) 21-60d" : t.holdDays <= 120 ? "4) 61-120d" : "5) >120d"))),
    table("BEST 8 SYMBOLS", new Map([...groupBy(r, (t) => t.symbol)].sort((a, b) => b[1].pnl - a[1].pnl).slice(0, 8))),
    table("WORST 8 SYMBOLS", new Map([...groupBy(r, (t) => t.symbol)].sort((a, b) => a[1].pnl - b[1].pnl).slice(0, 8))),
  ];
  return out.filter(Boolean).join("\n");
}
