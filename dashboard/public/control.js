"use strict";
/* The Control page: what runs by itself, whether it worked, and the buttons to run or stop it. Also the warning
   strip above every page when the laptop is on battery, a job has failed or the dashboard needs a restart. */
const Control = (() => {
  let data = null, said = "";
  const TASKS = {
    "Algoveda evening job": ["Evening run", "7 pm: prices, news, forecasts, lists, practice tests"],
    "Algoveda morning record": ["Morning lists", "8:15 on weekdays: the day's lists and the pre-open prices"],
    "Algoveda news database": ["News database", "8:00: news and the email digest"],
    "Algoveda US data": ["US data", "8:15: US prices and news"],
    "Algoveda website sync": ["Website update", "Every 30 minutes while this dashboard is closed"],
    "Algoveda weekly model test": ["Weekly model test", "Saturday 10:00"],
  };
  const result = (t) => (t.state === "Running" ? ["running now", "a"] : t.result === 0 ? ["worked", "g"] : t.result === 267011 ? ["not run yet", "a"]
    : t.result === 267014 ? ["stopped before finishing", "r"] : [`failed (code ${t.result})`, "r"]);
  const when = (iso) => (iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }) : "-");

  function view() {
    if (!data) return '<div class="card empty">Loading...</div>';
    if (data.error) return `<div class="card empty">${esc(data.error)}</div>`;
    const b = data.battery;
    const rows = data.tasks.filter((t) => TASKS[t.name]).map((t) => {
      const [name, about] = TASKS[t.name], [word, tone] = result(t), off = t.state === "Disabled";
      return `<tr><td class="sym">${name}<br><small class="mute">${about}</small></td><td><span class="pill ${off ? "a" : tone}">${off ? "switched off" : word}</span></td><td>${when(t.last)}</td><td>${off ? "-" : when(t.next)}</td>
        <td><button type="button" data-task="run" data-name="${esc(t.name)}" ${t.state === "Running" || off ? "disabled" : ""}>Run now</button> <button type="button" data-task="${off ? "enable" : "disable"}" data-name="${esc(t.name)}">${off ? "Switch on" : "Switch off"}</button></td></tr>`;
    }).join("");
    const steps = data.steps.map((s) => `<tr><td class="sym">${esc(s.name)}</td><td><span class="pill ${s.ok ? "g" : "r"}">${s.ok ? "worked" : "failed"}</span></td><td class="why">${esc(s.detail ?? "")}</td></tr>`).join("");
    const jobs = [["daily", "Run the whole evening routine"], ["refresh", "Download fresh prices"], ["news", "Get headlines"], ["forecast", "Forecast openings"], ["picks", "Rebuild tonight's list"], ["paper", "Update practice portfolio"], ["learn", "Learn and rebuild"]];
    return `${said ? `<div class="note-box">${esc(said)}</div>` : ""}
      <h2>This computer</h2><div class="card"><p>${b ? `Battery ${b.percent}%, ${b.charging ? '<span class="pos">charger connected</span>' : '<span class="neg">running on battery: plug in the charger, or Windows may sleep in the middle of a job</span>'}` : "No battery found."}</p>
        <p>${data.canRestart ? '<button type="button" data-task="restart">Restart dashboard</button> <button type="button" data-task="stop">Stop dashboard</button>' : '<span class="mute">Restart and Stop appear when the dashboard is started with Start_Algoveda.bat.</span>'}</p></div>
      <h2>What runs by itself</h2><div class="card tscroll"><table><tr><th>Job</th><th>Last result</th><th>Last run</th><th>Next run</th><th></th></tr>${rows || '<tr><td colspan="5">No jobs are set up. Start Algoveda with Start_Algoveda.bat.</td></tr>'}</table>
        <p class="hint">These run whether or not the dashboard is open, as long as the computer is on and you are signed in. A failed step is tried once more by itself.</p></div>
      <h2>Run something now</h2><div class="card">${jobs.map(([id, label]) => `<button type="button" data-job="${id}">${label}</button>`).join(" ")}</div>
      <h2>Last evening run, step by step</h2><div class="card tscroll">${steps ? `<table><tr><th>Step</th><th>Result</th><th>What it said</th></tr>${steps}</table>` : '<p class="mute">No run recorded yet.</p>'}</div>`;
  }

  const strip = document.createElement("div");
  function warn() {
    const list = [];
    if (data?.stale) list.push('The program has been updated since this dashboard started. <a href="#control">Restart it</a> to use the new version.');
    if (data?.battery && !data.battery.charging) list.push(`The laptop is on battery (${data.battery.percent}%). Plug in the charger, or the daily jobs may stall.`);
    const failed = data?.tasks?.filter((t) => TASKS[t.name] && t.state === "Ready" && ![0, 267011].includes(t.result)).map((t) => TASKS[t.name][0]) ?? [];
    if (failed.length) list.push(`Did not finish properly last time: ${esc(failed.join(", "))}. <a href="#control">See Control</a>.`);
    strip.innerHTML = list.map((t) => `<div class="note-box bad">${t}</div>`).join("");
  }

  async function load() {
    try { data = await (await fetch("/api/system")).json(); } catch { data = { error: "The dashboard server did not answer.", tasks: [], steps: [] }; }
    warn();
    if (location.hash === "#control") render();
  }
  document.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-task]");
    if (!b) return;
    const action = b.dataset.task, name = b.dataset.name;
    if (action === "stop" && !confirm("Stop the dashboard? To start it again, run Start_Algoveda.bat.")) return;
    if (action === "disable" && !confirm(`Switch off "${TASKS[name][0]}"? It will not run until you switch it on again.`)) return;
    try {
      const r = await (await fetch("/api/system", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, name }) })).json();
      said = r.error ?? r.note ?? "";
    } catch { said = "The server did not answer."; }
    if (action === "restart") return void setTimeout(() => location.reload(), 6000);
    render();
    load();
  });
  window.addEventListener("hashchange", () => { if (location.hash === "#control") load(); });
  window.addEventListener("DOMContentLoaded", () => { document.querySelector("#view")?.before(strip); load(); setInterval(load, 30_000); });
  return { view };
})();
