// Types and small helpers shared by the terminal's function files.

type Kind = "text" | "sym" | "num" | "int" | "pct";
export interface Column { key: string; label: string; kind: Kind }
export type Block =
  | { type: "stats"; items: { label: string; value: string; note?: string; tone?: number }[] }
  | { type: "table"; title?: string; columns: Column[]; rows: Record<string, unknown>[] }
  | { type: "line"; title?: string; points: { t: string; v: number; v2?: number }[]; legend?: [string, string]; unit?: string; range?: 252; levels?: import("./levels.js").Level[] }
  | { type: "news"; title?: string; items: { at: string; source: string; title: string; link: string }[] }
  | { type: "text"; text: string };

export interface Result {
  code: string;
  title: string;
  symbol?: string;
  asOf?: string;
  source: string;
  /** seconds after which the panel fetches again by itself */
  refresh?: number;
  /** alerts that have just been reached */
  alerts?: string[];
  blocks: Block[];
}

export interface Fn {
  code: string;
  aliases?: string[];
  usage: string;
  help: string;
  /** takes a stock before or after the code */
  symbol?: boolean;
  run(ctx: { symbol?: string; args: string[] }): Omit<Result, "code"> | Promise<Omit<Result, "code">>;
}

export const f = (n: number, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : "n/a");
export const p = (n: number, d = 2) => (Number.isFinite(n) ? `${n > 0 ? "+" : ""}${n.toFixed(d)}%` : "n/a");
export const col = (key: string, label: string, kind: Kind = "num"): Column => ({ key, label, kind });
export const text = (t: string): Block => ({ type: "text", text: t });
export const table = (columns: Column[], rows: Record<string, unknown>[], title?: string): Block => ({ type: "table", title, columns, rows });

export function need(symbol: string | undefined): string {
  if (!symbol) throw new Error("Type a stock first, for example RELIANCE DES");
  return symbol;
}

/** The name a price file uses for an NSE symbol: M&M is stored as M_M. */
export const fileSymbol = (s: string) => s.replace(/[^A-Za-z0-9]/g, "_");
