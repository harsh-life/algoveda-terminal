/**
 * Shares the crash model (research_py/quant/crash.py) rates in the riskiest third, for the momentum tests to
 * leave unbought. The list only speaks for the few days after its date, so replays of older days, and
 * backtests, are not touched by what was learnt later.
 */
import fs from "node:fs";

export function riskyOn(date: string, file = "state/crash.json"): Set<string> {
  try {
    const { asOf, third } = JSON.parse(fs.readFileSync(file, "utf8")) as { asOf: string; third: string[] };
    const age = (Date.parse(date) - Date.parse(asOf)) / 86_400_000;
    return new Set(age >= 0 && age <= 5 ? third : []);
  } catch {
    return new Set();
  }
}
