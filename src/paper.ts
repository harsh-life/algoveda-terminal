import fs from "node:fs";
import path from "node:path";
import { Engine, freshState, type EngineConfig } from "./engine.js";
import { getStrategy, mergeParams } from "./strategies/index.js";
import { sortedCalendar, DATA_DIR } from "./data/store.js";
import type { Bar, EngineState, Params, PendingOrder, Universe } from "./types.js";

export const STATE_DIR = path.resolve(process.env.ALGOVEDA_STATE ?? "state");

export interface ActualFill { date: string; symbol: string; side: "buy" | "sell"; price: number }

export interface PaperSession {
  /** name of the price folder the session was started on; running it on another would mix two markets */
  prices?: string;
  /** prices really paid, typed in by hand */
  actualFills?: ActualFill[];
  name: string;
  strategy: string;
  params: Params;
  engine: Partial<EngineConfig>;
  symbols: string[];
  startedOn: string;
  state: EngineState;
  /** close on `state.lastDate` of each held or ordered symbol, as the price files had it then */
  refClose?: Record<string, number>;
}

const fileFor = (name: string) => path.join(STATE_DIR, `paper_${name.replace(/[^\w\-]/g, "_")}.json`);

const openSymbols = (st: EngineState) => [...new Set([...Object.keys(st.positions), ...st.pending.map((o) => o.symbol)])];

/** Symbols a session still holds or has ordered. They must be loaded whatever a liquidity screen says. */
export const sessionSymbols = (name: string) => openSymbols(loadSession(name).state);

function closeOn(universe: Universe, sym: string, date: string): number | undefined {
  return [...(universe.get(sym) ?? [])].reverse().find((b) => b.t <= date)?.c;
}

function referenceCloses(universe: Universe, st: EngineState): Record<string, number> {
  return Object.fromEntries(openSymbols(st).flatMap((s) => { const c = closeOn(universe, s, st.lastDate ?? ""); return c ? [[s, c]] : []; }));
}

/**
 * A later download rewrites old prices after a split, bonus or dividend. Move the session's share counts and
 * price levels onto the new scale, or a 1:2 split would read as a 50% loss and fire every stop.
 */
function rescale(s: PaperSession, universe: Universe) {
  const last = s.state.lastDate ?? s.startedOn;
  for (const sym of openSymbols(s.state)) {
    const before = s.refClose?.[sym];
    const now = closeOn(universe, sym, last);
    if (!before || !now || Math.abs(now / before - 1) < 0.001) continue;
    const k = now / before;
    const price = (v: number | undefined) => (v === undefined ? undefined : v * k);
    const pos = s.state.positions[sym];
    if (pos) Object.assign(pos, { qty: pos.qty / k, entryPrice: pos.entryPrice * k, stop: price(pos.stop), takeProfit: price(pos.takeProfit), trailDist: price(pos.trailDist), initialRisk: price(pos.initialRisk) });
    for (const o of s.state.pending) if (o.symbol === sym) Object.assign(o, { qty: o.side === "buy" ? Math.floor(o.qty / k) : o.qty / k, stop: price(o.stop), takeProfit: price(o.takeProfit), trailDist: price(o.trailDist) });
    s.state.journal.push({ t: last, kind: "skip", symbol: sym, note: `price history re-adjusted by ${k.toFixed(4)} (split, bonus or dividend); position restated` });
  }
}

export function loadSession(name: string): PaperSession {
  const f = fileFor(name);
  if (!fs.existsSync(f)) throw new Error(`No paper session "${name}". Run: paper init ${name} --strategy ...`);
  return JSON.parse(fs.readFileSync(f, "utf8")) as PaperSession;
}
export function saveSession(s: PaperSession) {
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const tmp = fileFor(s.name) + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(s)); // write-then-rename so a crash can't corrupt the session
  fs.renameSync(tmp, fileFor(s.name));
}

/** Stand a session up at the latest bar: it holds cash, and queues whatever the strategy wants at the next open. */
export function initSession(name: string, universe: Universe, bench: Bar[] | undefined, o: { strategy: string; params?: Params; engine?: Partial<EngineConfig> }): PaperSession {
  if (fs.existsSync(fileFor(name))) throw new Error(`Session "${name}" already exists (delete ${fileFor(name)} to start over).`);
  const def = getStrategy(o.strategy);
  const params = mergeParams(def, o.params);
  const cal = sortedCalendar(universe);
  const last = cal[cal.length - 1];
  const eng = new Engine(o.engine ?? {}, universe, bench, freshState(o.engine?.capital ?? 1_000_000));
  eng.prime(last);
  eng.state.lastDate = last;
  eng.state.equityCurve.push({ t: last, equity: eng.equity(), cash: eng.state.cash, exposure: 0, positions: 0 });
  eng.decide(last, def.create(params, universe, bench).onBar(eng.context(last)));
  const s: PaperSession = { name, prices: path.basename(DATA_DIR), strategy: def.name, params, engine: o.engine ?? {}, symbols: [...universe.keys()], startedOn: last, state: eng.state, refClose: referenceCloses(universe, eng.state) };
  saveSession(s);
  return s;
}

export interface RunSummary {
  newDays: number;
  fills: string[];
  pendingOrders: PendingOrder[];
  equity: number;
}

/** Replay every bar after the session's last processed date; deterministic and idempotent. */
export function runSession(name: string, universe: Universe, bench: Bar[] | undefined): RunSummary {
  const s = loadSession(name);
  if (s.prices && s.prices !== path.basename(DATA_DIR)) throw new Error(`Session "${name}" uses the prices in ${s.prices}, not ${path.basename(DATA_DIR)}. Set ALGOVEDA_DATA=${s.prices}.`);
  const def = getStrategy(s.strategy);
  const journalStart = s.state.journal.length;
  rescale(s, universe);
  const eng = new Engine(s.engine, universe, bench, s.state);
  const last = s.state.lastDate ?? s.startedOn;
  eng.prime(last);
  const strat = def.create(s.params, universe, bench);
  const dates = sortedCalendar(universe).filter((d) => d > last);
  for (const d of dates) {
    eng.step(d);
    eng.decide(d, strat.onBar(eng.context(d)));
  }
  s.state = eng.state;
  s.refClose = referenceCloses(universe, s.state);
  saveSession(s);
  const fills = s.state.journal.slice(journalStart).filter((j) => j.kind !== "decision").map((j) => `${j.t} ${j.kind.toUpperCase()} ${j.side ?? ""} ${j.symbol ?? ""} ${j.qty ?? ""}${j.price ? " @ " + j.price.toFixed(2) : ""} ${j.note ?? ""}`.replace(/\s+/g, " ").trim());
  return { newDays: dates.length, fills, pendingOrders: s.state.pending, equity: eng.equity() };
}
