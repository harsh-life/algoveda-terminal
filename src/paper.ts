import fs from "node:fs";
import path from "node:path";
import { Engine, freshState, type EngineConfig } from "./engine.js";
import { getStrategy, mergeParams } from "./strategies/index.js";
import { sortedCalendar } from "./data/store.js";
import type { Bar, EngineState, Params, PendingOrder, Universe } from "./types.js";

export const STATE_DIR = path.resolve(process.env.ALGOVEDA_STATE ?? "state");

export interface PaperSession {
  name: string;
  strategy: string;
  params: Params;
  engine: Partial<EngineConfig>;
  symbols: string[];
  startedOn: string;
  state: EngineState;
}

const fileFor = (name: string) => path.join(STATE_DIR, `paper_${name.replace(/[^\w\-]/g, "_")}.json`);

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
  const s: PaperSession = { name, strategy: def.name, params, engine: o.engine ?? {}, symbols: [...universe.keys()], startedOn: last, state: eng.state };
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
  const def = getStrategy(s.strategy);
  const eng = new Engine(s.engine, universe, bench, s.state);
  const last = s.state.lastDate ?? s.startedOn;
  eng.prime(last);
  const strat = def.create(s.params, universe, bench);
  const dates = sortedCalendar(universe).filter((d) => d > last);
  const journalStart = s.state.journal.length;
  for (const d of dates) {
    eng.step(d);
    eng.decide(d, strat.onBar(eng.context(d)));
  }
  s.state = eng.state;
  saveSession(s);
  const fills = s.state.journal.slice(journalStart).filter((j) => j.kind !== "decision").map((j) => `${j.t} ${j.kind.toUpperCase()} ${j.side ?? ""} ${j.symbol ?? ""} ${j.qty ?? ""}${j.price ? " @ " + j.price.toFixed(2) : ""} ${j.note ?? ""}`.replace(/\s+/g, " ").trim());
  return { newDays: dates.length, fills, pendingOrders: s.state.pending, equity: eng.equity() };
}
