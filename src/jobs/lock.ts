// One evening run at a time, whether the timer or the dashboard button started it: both write the same files.
import fs from "node:fs";
import os from "node:os";

export type Holder = { pid: number; since: string; step?: number; total?: number; name?: string };

/** Who holds the lock, or null when nobody does. A lock left behind by a run that died does not count. */
export function holder(file: string): Holder | null {
  try {
    const h = JSON.parse(fs.readFileSync(file, "utf8")) as Holder;
    // process numbers get reused after a restart, so a lock from before the computer started is not believed
    if (Date.parse(h.since) < Date.now() - os.uptime() * 1000) return null;
    process.kill(h.pid, 0); // throws when no such process is running
    return h;
  } catch {
    return null;
  }
}

/** How far the run has got, kept in the lock so the dashboard can show it however the run was started. */
export function mark(file: string, step: number, total: number, name: string): void {
  const h = holder(file);
  if (h?.pid === process.pid) fs.writeFileSync(file, JSON.stringify({ ...h, step, total, name }));
}

/** True when the lock is now ours. */
export function take(file: string): boolean {
  for (let tries = 0; tries < 2; tries++) {
    try {
      fs.writeFileSync(file, JSON.stringify({ pid: process.pid, since: new Date().toISOString() }), { flag: "wx" });
      return true;
    } catch {
      if (holder(file)) return false;
      fs.rmSync(file, { force: true });
    }
  }
  return false;
}
