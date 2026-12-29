import { test } from "node:test";
import assert from "node:assert/strict";
import { parseFiling } from "../src/pulse/ingestion/insider_trading_pull.js";

test("an insider filing file gives one trade per person, with the holding as a percent", () => {
  const tag = (name: string, value: string, context = "Disclosure1") => `<in-bse-co:${name} contextRef="${context}" decimals="INF">${value}</in-bse-co:${name}>`;
  const xml = tag("Symbol", "X", "MainI") + tag("NameOfThePerson", "A &amp; B") + tag("SecuritiesAcquiredOrDisposedTransactionType", "Sell") +
    tag("SecuritiesAcquiredOrDisposedNumberOfSecurity", "15000") + tag("SecuritiesHeldPostAcquistionOrDisposalPercentageOfShareholding", "0.0026") + tag("DateOfIntimationToCompany", "2026-12-29");
  const [t, ...rest] = parseFiling(xml, { appId: "7", symbol: "X", companyName: "X Ltd", xmlFileName: "" });
  assert.equal(rest.length, 0);
  assert.deepEqual([t.acqName, t.tdpTransactionType, t.secAcq, t.afterAcqSharesPer, t.intimDt, t.did], ["A & B", "Sell", "15000", "0.26", "2026-12-29", "7-Disclosure1"]);
});
