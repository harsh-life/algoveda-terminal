export interface Bar {
  t: string; // YYYY-MM-DD (trading day)
  o: number;
  h: number;
  l: number;
  c: number;
  v: number;
}

export type Universe = Map<string, Bar[]>;
export type ParamValue = number | string | boolean | string[];
export type Params = Record<string, ParamValue>;

/** What a strategy wants for a symbol. Anything it doesn't mention is left alone. */
export interface Decision {
  symbol: string;
  want: "long" | "flat";
  /** Absolute stop price (long). Used for risk sizing and as a protective stop. */
  stop?: number;
  takeProfit?: number;
  /** Trailing distance in price units; stop ratchets to close - trailDist. */
  trailDist?: number;
  /** Ranking when more candidates than free slots (higher first). */
  score?: number;
  /** Optional cap on this position as a fraction of equity. */
  weight?: number;
  /** multiplies the sized notional (still capped by maxPositionPct); e.g. 0.5 = half size */
  /** size the position at exactly `weight` of equity, whatever the number of slots */
  fixedWeight?: boolean;
  sizeMult?: number;
  /** entry-context labels carried onto the Trade so a learner can study outcomes */
  tags?: Record<string, string>;
  reason?: string;
}

export interface Position {
  symbol: string;
  qty: number;
  entryDate: string;
  entryPrice: number;
  entryCost: number;
  stop?: number;
  takeProfit?: number;
  trailDist?: number;
  initialRisk?: number; // per-share risk at entry, for R-multiples
  tags?: Record<string, string>;
}

export interface PendingOrder {
  symbol: string;
  side: "buy" | "sell";
  qty: number; // buys: planned qty; sells: ignored (sell all)
  decidedOn: string;
  reason?: string;
  stop?: number;
  takeProfit?: number;
  trailDist?: number;
  tags?: Record<string, string>;
}

export interface Trade {
  symbol: string;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  qty: number;
  pnl: number; // net of all costs
  pnlPct: number; // net return on cost basis
  costs: number;
  holdDays: number;
  exitReason: string;
  rMultiple?: number;
  tags?: Record<string, string>;
}

export interface EquityPoint {
  t: string;
  equity: number;
  cash: number;
  exposure: number; // invested fraction of equity
  positions: number;
}

export interface EngineState {
  cash: number;
  positions: Record<string, Position>;
  pending: PendingOrder[];
  equityCurve: EquityPoint[];
  trades: Trade[];
  peakEquity: number;
  haltUntil?: string; // no new entries before this date (kill switch)
  lastDate?: string;
  totalCosts: number;
  journal: JournalEntry[];
}

export interface JournalEntry {
  t: string;
  kind: "fill" | "stop" | "target" | "kill" | "skip" | "decision";
  symbol?: string;
  side?: "buy" | "sell";
  qty?: number;
  price?: number;
  note?: string;
}

export interface StrategyContext {
  date: string;
  symbols: string[];
  /** index of today's bar in the symbol's series, or -1 if it did not trade today */
  idx(sym: string): number;
  bar(sym: string): Bar | undefined;
  series(sym: string): Bar[];
  position(sym: string): Position | undefined;
  /** trades closed so far (append-only; everything here is already known at decision time) */
  closedTrades(): readonly Trade[];
  equity: number;
  /** benchmark bar index for today (or -1) */
  benchIdx(): number;
}

export interface StrategyInstance {
  /** number of bars before signals are meaningful (informational) */
  warmup: number;
  onBar(ctx: StrategyContext): Decision[];
}

export interface StrategyDef {
  name: string;
  description: string;
  defaults: Params;
  /** default optimisation grid (numeric params only) */
  grid?: Record<string, number[]>;
  validate?(p: Params): boolean;
  create(params: Params, universe: Universe, benchmark?: Bar[]): StrategyInstance;
}
