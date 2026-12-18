/**
 * Indian equity transaction costs. Rates are configurable because exchanges/SEBI
 * revise them - treat the presets as sensible defaults, not gospel.
 */
export interface CostModel {
  name: string;
  brokeragePct: number; // fraction of turnover
  brokerageCap: number; // max per order in INR (0 = uncapped)
  sttBuyPct: number;
  sttSellPct: number;
  exchangePct: number;
  sebiPct: number;
  stampBuyPct: number;
  gstPct: number; // on brokerage + exchange + sebi
  dpChargeSell: number; // flat INR per sell order (depository charge), delivery only
}

export const COST_PRESETS: Record<string, CostModel> = {
  // Zero-brokerage delivery: STT both sides, stamp on buy, DP charge on sell.
  delivery: { name: "delivery", brokeragePct: 0, brokerageCap: 0, sttBuyPct: 0.001, sttSellPct: 0.001, exchangePct: 0.0000297, sebiPct: 0.000001, stampBuyPct: 0.00015, gstPct: 0.18, dpChargeSell: 15.93 },
  // Discount-broker style: 0.03% capped at INR 20/order, intraday STT on sell only.
  intraday: { name: "intraday", brokeragePct: 0.0003, brokerageCap: 20, sttBuyPct: 0, sttSellPct: 0.00025, exchangePct: 0.0000297, sebiPct: 0.000001, stampBuyPct: 0.00003, gstPct: 0.18, dpChargeSell: 0 },
  none: { name: "none", brokeragePct: 0, brokerageCap: 0, sttBuyPct: 0, sttSellPct: 0, exchangePct: 0, sebiPct: 0, stampBuyPct: 0, gstPct: 0, dpChargeSell: 0 },
};

export function resolveCostModel(m: string | CostModel | undefined): CostModel {
  if (!m) return COST_PRESETS.delivery;
  if (typeof m === "string") {
    const found = COST_PRESETS[m];
    if (!found) throw new Error(`Unknown cost model "${m}" (have: ${Object.keys(COST_PRESETS).join(", ")})`);
    return found;
  }
  return m;
}

export function orderCost(model: CostModel, side: "buy" | "sell", notional: number): number {
  let brokerage = notional * model.brokeragePct;
  if (model.brokerageCap > 0) brokerage = Math.min(brokerage, model.brokerageCap);
  const exchange = notional * model.exchangePct;
  const sebi = notional * model.sebiPct;
  const gst = (brokerage + exchange + sebi) * model.gstPct;
  const stt = notional * (side === "buy" ? model.sttBuyPct : model.sttSellPct);
  const stamp = side === "buy" ? notional * model.stampBuyPct : 0;
  const dp = side === "sell" ? model.dpChargeSell : 0;
  return brokerage + exchange + sebi + gst + stt + stamp + dp;
}

/** Scale all percentage costs (for cost-stress testing). */
export function scaleCosts(m: CostModel, k: number): CostModel {
  return { ...m, name: `${m.name}x${k}`, brokeragePct: m.brokeragePct * k, brokerageCap: m.brokerageCap * k, sttBuyPct: m.sttBuyPct * k, sttSellPct: m.sttSellPct * k, exchangePct: m.exchangePct * k, sebiPct: m.sebiPct * k, stampBuyPct: m.stampBuyPct * k, dpChargeSell: m.dpChargeSell * k };
}
