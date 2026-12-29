import { test } from "node:test";
import assert from "node:assert/strict";
import { fundMoves, parseCsv, riskFlags } from "../src/sources/tigzig.js";

test("quoted commas and line breaks stay in one field", () => {
  assert.deepEqual(parseCsv('a,b\n"x, ""y""\nz",2\n'), [{ a: 'x, "y"\nz', b: "2" }]);
});

test("old events drop off, pledges and surveillance are flagged, serious ones first", () => {
  const risk = riskFlags(
    [{ Symbol: "A", "Forensic audit": "2020-01-01", "In insolvency": "no", "Auditor resigned": "2026-12-01" }],
    [{ symbol: "A", gsm_stage: "", long_term_asm_stage: "", short_term_asm_stage: "", esm_stage: "", is_irp: "true", is_bz_sz: "false" }],
    [{ nse_symbol: "B", shp_quarter: "30-Jun-2026", perc_encumbered_promoter: "80" }, { nse_symbol: "B", shp_quarter: "30-Sep-2026", perc_encumbered_promoter: "12" }],
    [], Date.parse("2026-12-29"));
  assert.deepEqual(risk.A.map((f) => f[0]), ["high", "watch"]);
  assert.deepEqual(risk.B, [["watch", "Promoters have pledged or tied up 12% of their shares (30-Sep-2026)"]]);
});

test("fund buying is measured only over funds that reported both months", () => {
  const h = (fund_code: string, month_end: string, quantity: string) => ({ fund_code, month_end, quantity, nse_symbol: "X", asset_group: "Equity", market_value_lakh: String(Number(quantity) * 100 / 1e5) });
  const m = fundMoves([h("one", "2026-10-31", "100000"), h("one", "2026-11-30", "200000"), h("new", "2026-11-30", "900000")]);
  assert.deepEqual(m.stocks, { X: [1, 100, 1] });
});
