/** Supabase returns at most 1000 rows a request whatever limit is asked for, so longer reads go in pages. */
export async function allRows<T>(page: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>, max = Infinity): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; from < max; from += 1000) {
    const { data, error } = await page(from, Math.min(from + 999, max - 1));
    if (error) throw error;
    const got = (data ?? []) as T[];
    rows.push(...got);
    if (got.length < 1000) break;
  }
  return rows;
}

/** Today's date in India, where the trading day is. */
export const istDate = (now = Date.now()) => new Date(now + 19_800_000).toISOString().slice(0, 10);

/** The newest date whose price is final: today only counts once the market has closed. */
export function lastClosedDate(now = Date.now()): string {
  const ist = new Date(now + 19_800_000).toISOString();
  return ist.slice(11, 16) >= "15:45" ? ist.slice(0, 10) : istDate(now - 864e5);
}
