/* Light or dark. Until a choice is made the device decides; the choice is kept in this browser and
   shared by the dashboard and the website pages it serves. The style sheets keep one set of dark rules,
   written for the device setting, and this switches those rules on or off. */
(() => {
  const KEY = "algoveda.theme";
  const device = matchMedia("(prefers-color-scheme:dark)");
  const chosen = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
  const isDark = () => (chosen() ?? (device.matches ? "dark" : "light")) === "dark";
  function apply() {
    const t = chosen();
    for (const sheet of document.styleSheets) {
      for (const rule of sheet.cssRules) {
        if (!rule.media || !(rule.dark ??= /prefers-color-scheme:\s*dark/.test(rule.media.mediaText))) continue;
        rule.media.mediaText = t === "dark" ? "all" : t === "light" ? "not all" : "(prefers-color-scheme:dark)";
      }
    }
    for (const b of document.querySelectorAll("[data-theme-toggle]")) b.textContent = isDark() ? "Light mode" : "Dark mode";
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest("[data-theme-toggle]")) return;
    try { localStorage.setItem(KEY, isDark() ? "light" : "dark"); } catch { return; }
    apply();
  });
  // the All data page is a frame inside the dashboard, and follows the switch made outside it
  window.addEventListener("storage", (e) => { if (e.key === KEY) apply(); });
  device.addEventListener("change", apply);
  apply();
  document.addEventListener("DOMContentLoaded", apply);
})();
