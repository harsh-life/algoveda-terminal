// Support and resistance: prices a share has turned back from before. A description of the past, not a forecast.
export interface Level { v: number; kind: "support" | "resistance"; label: string }

const SPAN = 5; // a turn is the highest high, or lowest low, of the five days either side
const WIDTH = 1.02; // turns within 2% of each other are one level

/** Up to two levels above and two below the last close, nearest first, that the last year turned at twice or more. */
export function levels(bars: { h: number; l: number; c: number }[]): Level[] {
  let x = bars.slice(-252);
  // a jump of 30% in a day is a split or a demerger left unadjusted: prices before it are a different share
  let cut = 0;
  for (let i = 1; i < x.length; i++) if (Math.abs(x[i].c / x[i - 1].c - 1) > 0.3) cut = i;
  if (cut > 0) x = x.slice(cut);
  const turns: { v: number; day: number }[] = [];
  for (let i = SPAN; i < x.length - SPAN; i++) {
    const near = x.slice(i - SPAN, i + SPAN + 1);
    if (x[i].h === Math.max(...near.map((b) => b.h))) turns.push({ v: x[i].h, day: i });
    if (x[i].l === Math.min(...near.map((b) => b.l))) turns.push({ v: x[i].l, day: i });
  }
  const zones: { v: number; day: number }[][] = [];
  for (const t of turns.sort((a, b) => a.v - b.v)) {
    const zone = zones.at(-1);
    if (zone && t.v <= zone[0].v * WIDTH) zone.push(t);
    else zones.push([t]);
  }
  // days close together are one visit: a flat top or a few days at one price is a single turn
  const visits = (z: { day: number }[]) => z.map((t) => t.day).sort((a, b) => a - b).filter((d, i, all) => !i || d - all[i - 1] > SPAN).length;
  const held = zones.map((z) => ({ v: Math.round((z.reduce((a, t) => a + t.v, 0) / z.length) * 100) / 100, n: visits(z) })).filter((z) => z.n >= 2);
  const last = x.at(-1)?.c ?? 0;
  const named = (z: { v: number; n: number }, kind: Level["kind"]): Level => ({ v: z.v, kind, label: `${kind === "support" ? "Support" : "Resistance"} ${z.v.toLocaleString("en-IN", { maximumFractionDigits: 1 })}, turned ${z.n} times` });
  return [
    ...held.filter((z) => z.v > last).slice(0, 2).map((z) => named(z, "resistance")),
    ...held.filter((z) => z.v < last).slice(-2).reverse().map((z) => named(z, "support")),
  ];
}
