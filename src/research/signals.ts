// Records headline tone and foreign fund positions every day, and tests whether either says anything about the next move.
import fs from "node:fs";
import path from "node:path";
import { HISTORY, positions, type PositionDay } from "./history.js";
import { spearman } from "../predict/rls.js";
import { companyNames } from "../terminal/market.js";
import { matching } from "../terminal/news.js";
import type { Bar } from "../types.js";

const GOOD = /\b(surges?|surged|soars?|jumps?|jumped|rall(y|ies|ied)|gains?|gained|rises?|rose|beats?|upgrades?|upgraded|record high|wins?|bags?|profit (up|rises|jumps)|strong|outperforms?|buyback|bonus|approval|approves|expands?)\b/gi;
const BAD = /\b(falls?|fell|drops?|dropped|plunges?|plunged|slumps?|slumped|sinks?|tumbles?|crash(es|ed)?|loses?|losses|loss|misses|missed|downgrades?|downgraded|weak|probe|raid|fraud|default(s|ed)?|penalty|fine[ds]?|ban(s|ned)?|resigns?|lawsuit|recall)\b/gi;

/** A plain word count, from -1 (all bad words) to 1 (all good). It misses irony and negation. */
export function tone(title: string): number {
  const good = title.match(GOOD)?.length ?? 0;
  const bad = title.match(BAD)?.length ?? 0;
  return good + bad ? (good - bad) / (good + bad) : 0;
}

type Story = { source: string; title: string; link: string; at: string };
const file = (name: string) => path.join(HISTORY, name);
const read = (name: string) => (fs.existsSync(file(name)) ? fs.readFileSync(file(name), "utf8").trim().split(/\r?\n/).slice(1).filter(Boolean) : []);

/** Replaces the rows of the days given and keeps every earlier day. */
function upsert(name: string, head: string, rows: string[]) {
  const days = new Set(rows.map((r) => r.slice(0, 10)));
  const kept = read(name).filter((r) => !days.has(r.slice(0, 10)));
  fs.mkdirSync(HISTORY, { recursive: true });
  fs.writeFileSync(file(name), [head, ...[...kept, ...rows].sort()].join("\n") + "\n");
}

export function logNews(stories: Story[], names = companyNames()): number {
  const byDay = new Map<string, Story[]>();
  for (const s of stories) {
    const day = new Date(Date.parse(s.at) + 19_800_000).toISOString().slice(0, 10);
    (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(s);
  }
  // the oldest day in the store is partly expired, so it would overwrite a fuller record
  const days = [...byDay.keys()].sort().slice(1);
  const market: string[] = [], company: string[] = [];
  const avg = (list: Story[]) => (list.reduce((a, s) => a + tone(s.title), 0) / list.length).toFixed(4);
  for (const day of days) {
    const list = byDay.get(day)!;
    market.push(`${day},${list.length},${avg(list)}`);
    for (const [symbol, name] of Object.entries(names)) {
      const about = matching(list, symbol, name);
      if (about.length) company.push(`${day},${symbol},${about.length},${avg(about)}`);
    }
  }
  upsert("news_daily.csv", "date,headlines,tone", market);
  upsert("news_company.csv", "date,symbol,headlines,tone", company);
  return days.length;
}

export interface Test { label: string; ahead: number; period: string; days: number; ic: number; t: number }

/**
 * Rank correlation between a value known after day t's close and the index move from the next open to the close
 * `ahead` days later. Overlapping windows are counted as `days / ahead` independent ones.
 */
export function predictive(signal: Map<string, number>, index: Bar[], ahead: number, keep: (date: string) => boolean) {
  const x: number[] = [], y: number[] = [];
  for (let i = 0; i + ahead < index.length; i++) {
    const v = signal.get(index[i].t);
    if (v === undefined || !Number.isFinite(v) || !keep(index[i].t)) continue;
    x.push(v);
    y.push(index[i + ahead].c / index[i + 1].o - 1);
  }
  const ic = spearman(x, y);
  const n = x.length / ahead;
  return { days: x.length, ic, t: n > 2 ? ic * Math.sqrt((n - 2) / Math.max(1e-9, 1 - ic * ic)) : 0 };
}

export function positionSignals(rows: PositionDay[]): [string, Map<string, number>][] {
  const share = rows.map((r) => (r.long / (r.long + r.short)) * 100);
  const level = new Map(rows.map((r, i) => [r.date, share[i]]));
  const change = new Map(rows.map((r, i) => [r.date, i >= 5 ? share[i] - share[i - 5] : NaN]));
  return [["foreign funds long share", level], ["5 day change in that share", change]];
}

export function testSignals(index: Bar[], split = "2023-01-01"): { tests: Test[]; newsDays: number } {
  const periods: [string, (d: string) => boolean][] = [[`to ${split}`, (d) => d < split], [`from ${split}`, (d) => d >= split]];
  const tests: Test[] = [];
  for (const [label, signal] of positionSignals(positions())) {
    for (const ahead of [1, 5, 20]) for (const [period, keep] of periods) tests.push({ label, ahead, period, ...predictive(signal, index, ahead, keep) });
  }
  const news = new Map(read("news_daily.csv").map((r) => r.split(",")).map((p) => [p[0], Number(p[2])]));
  const newsDays = index.filter((b) => news.has(b.t)).length;
  if (newsDays >= 60) for (const ahead of [1, 5]) tests.push({ label: "headline tone", ahead, period: "all", ...predictive(news, index, ahead, () => true) });
  return { tests, newsDays };
}
