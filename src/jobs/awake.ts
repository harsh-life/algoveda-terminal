// A laptop left alone sleeps after a few minutes, and a running job sleeps with it. This holds it awake until this
// process ends. On battery Windows may still override that, so long jobs want the charger in.
import { spawn } from "node:child_process";

export function keepAwake() {
  if (process.platform !== "win32") return;
  const helper = spawn("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", "scripts/keep_awake.ps1", "-ProcessId", String(process.pid)], { stdio: "ignore", windowsHide: true });
  helper.on("error", () => {});
  helper.unref();
}
