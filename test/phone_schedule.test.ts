import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error the scheduler is plain JavaScript, run inside the phone
import { due, JOBS } from "../engine/scheduler.mjs";

const jobs = JOBS.map((j: object) => ({ ...j, ready: () => true }));
const ids = (when: string, done = {}) => due(new Date(when), done, jobs).map((j: { id: string }) => j.id);

test("the phone starts each job when the computer would", () => {
  // Friday 1 January 2027
  assert.deepEqual(ids("2027-01-01T07:59:00"), []);
  assert.deepEqual(ids("2027-01-01T08:16:00"), ["news-db", "us", "morning"]);
  assert.deepEqual(ids("2027-01-01T19:00:00", { "news-db": { day: "2027-01-01" }, us: { day: "2027-01-01" } }), ["evening"]);
});

test("a missed morning record is not made after the market has opened", () => {
  assert.ok(!ids("2027-01-01T09:30:00").includes("morning"));
});

test("the weekly test is on Saturdays and the morning record is not", () => {
  const saturday = ids("2027-01-02T10:05:00");
  assert.ok(saturday.includes("weekly"));
  assert.ok(!ids("2027-01-02T08:20:00").includes("morning"));
});
