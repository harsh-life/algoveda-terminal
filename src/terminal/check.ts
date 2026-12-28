// Comparing stored prices with NSE's. Stored history is adjusted for splits, bonus issues and dividends,
// NSE's is not, so the recorded corporate actions say what difference to expect on each day.

export interface Action { exDate: string; actionType: string; purpose: string; adjustmentFactor: number }
export interface Day { date: string; close: number }

/** What stored / NSE should be on `date`: the product of every later action's effect. */
export function expectedRatio(date: string, actions: Action[], official: Day[]): number {
  let ratio = 1;
  for (const a of actions) {
    if (a.exDate <= date) continue;
    if (a.adjustmentFactor > 0 && a.adjustmentFactor !== 1) ratio *= a.adjustmentFactor;
    else if (a.actionType === "DIVIDEND") {
      const paid = [...a.purpose.matchAll(/R[se]\.?\s*([\d.]+)/gi)].reduce((s, m) => s + Number(m[1]), 0);
      const before = official.filter((d) => d.date < a.exDate).at(-1)?.close;
      if (paid && before) ratio *= 1 - paid / before;
    }
  }
  return ratio;
}
