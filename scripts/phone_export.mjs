// Packs what the phone needs to carry on this computer's work: records, price files and keys. Run Phone_Export.bat.
// The file holds your keys: copy it to your own phone only, and delete it afterwards.
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."));
// the model's score dumps are left behind: the phone writes them again when it next learns
const OUT = "algoveda-phone.tar.gz";

const history = fs.existsSync("data_history")
  // the big Kaggle folders are rebuilt when needed; the single files and the pre-open record are not
  ? fs.readdirSync("data_history", { withFileTypes: true }).filter((f) => (f.isFile() && !f.name.endsWith(".pkl")) || f.name === "preopen" || f.name === "tigzig").map((f) => `data_history/${f.name}`)
  : [];
const parts = [".env", "state", "signals", "reports", "data500", "data_bhav", "data_global", "data", "bhav", ...history].filter((p) => fs.existsSync(p));
const kaggle = fs.existsSync(path.join(os.homedir(), ".kaggle")) ? ["-C", os.homedir(), ".kaggle"] : [];

console.log("Packing for the phone. This takes a few minutes.");
const made = spawnSync("tar", ["--exclude=state/removed", "--exclude=*.lock", "--exclude=signals/ml_scores*.csv", "--exclude=signals/oos_scores*.pkl", "-czf", OUT, ...parts, ...kaggle], { stdio: "inherit" });
if (made.status !== 0) { console.log("That did not work."); process.exit(1); }
console.log(`\nMade ${path.resolve(OUT)} (${Math.round(fs.statSync(OUT).size / 1e6)} MB).`);
console.log("1. Copy it to your phone by USB cable.\n2. In the app: Settings, Computer on this phone, Bring data from your PC.\n3. Delete the file from the phone and from here: it holds your keys.");
