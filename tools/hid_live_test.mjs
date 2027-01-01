import { chromium } from "../vendor/pw/node_modules/playwright-core/index.mjs";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = path.join(root, "vendor", "edge-lt104-profile");
fs.mkdirSync(profile, { recursive: true });
const executablePath = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const context = await chromium.launchPersistentContext(profile, {
  executablePath,
  headless: false,
  viewport: { width: 1440, height: 960 },
  args: ["--window-size=1480,1020", "--window-position=40,30", "--no-first-run", "--no-default-browser-check", "--disable-features=msEdgeFirstRunExperience"],
});
const report = { startedAt: new Date().toISOString(), stages: [] };
const stage = (name, data) => {
  const entry = { name, t: new Date().toISOString(), ...(data || {}) };
  report.stages.push(entry);
  console.log(JSON.stringify(entry));
};
try {
  let pages = context.pages();
  const page = pages[0] || await context.newPage();
  page.on("pageerror", (error) => stage("pageerror", { message: error.message }));
  page.on("console", (message) => { if (message.type() === "error") stage("console_error", { text: message.text() }); });
  await page.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await page.waitForTimeout(900);
  stage("page_ready", { title: await page.title(), webhid: await page.evaluate(() => "hid" in navigator) });

  // This click is the user gesture which opens the real browser HID chooser.
  await page.locator("#connectBtn").click();
  stage("chooser_requested", { hint: "Select the 1A2C:8280 LT104 entry in the Edge chooser" });
  let connected = false;
  for (let i = 0; i < 240; i += 1) {
    await page.waitForTimeout(250);
    connected = await page.evaluate(() => !!window.lt104App?.state?.connected);
    if (connected) break;
    const state = await page.evaluate(() => document.querySelector("#connectionState")?.dataset.state);
    if (state === "error") break;
  }
  const after = await page.evaluate(() => {
    const s = window.lt104App.state;
    const d = s.device;
    const safe = d ? {
      productName: d.productName, vendorId: d.vendorId, productId: d.productId, opened: d.opened,
      collections: d.collections.map((c) => ({
        usagePage: c.usagePage, usage: c.usage,
        inputReports: c.inputReports.map((r) => ({ reportId: r.reportId, items: r.items.length })),
        outputReports: c.outputReports.map((r) => ({ reportId: r.reportId, items: r.items.length })),
        featureReports: c.featureReports.map((r) => ({ reportId: r.reportId, items: r.items.length })),
      })),
    } : null;
    const skip = document.querySelector(".skip-link");
    const skipStyle = getComputedStyle(skip);
    return {
      connected: s.connected, device: safe, badge: document.querySelector("#connectionLabel").textContent,
      uiDiagnostics: {
        activeTag: document.activeElement?.tagName, activeId: document.activeElement?.id, activeClass: document.activeElement?.className,
        htmlClass: document.documentElement.className, scrollY: window.scrollY,
        skipTop: skipStyle.top, skipPosition: skipStyle.position, skipRectTop: Math.round(skip.getBoundingClientRect().top),
      },
    };
  });
  report.deviceAfterChooser = after;
  stage("connection_result", { connected: after.connected, badge: after.badge, device: after.device });

  if (after.connected) {
    await page.screenshot({ path: path.join(root, "evidence", "screenshots", "04-edge-connected.png"), fullPage: true });
    // First transmission keeps the verified default values. It proves that WebHID accepts the report shape.
    const first = await page.evaluate(async () => {
      const api = window.lt104App;
      api.selectMode(5);
      api.state.draft.brightness = 6; api.state.draft.speed = 4; api.state.draft.direction = 0; api.state.draft.colorIndex = 0; api.state.draft.colorSelector = 0;
      const ok = await api.applyDraft();
      return { ok, connected: api.state.connected, lastSend: api.state.lastSend ? { bytes: api.state.lastSend.bytes, modeName: api.state.lastSend.modeName } : null, badge: document.querySelector("#draftBadge").textContent, fact: document.querySelector("#factLastSend").textContent, toast: document.querySelector(".toast:last-child")?.textContent || "" };
    });
    report.statePreservingSend = first;
    stage("state_preserving_send", first);
    if (first.ok) {
      // Dismiss transient notifications so the archived screenshot shows the settled state.
      await page.evaluate(() => document.querySelectorAll(".toast").forEach((toast) => toast.click()));
      await page.waitForTimeout(450);
      await page.evaluate(() => {
        if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
        document.documentElement.classList.remove("keyboard-nav");
        window.scrollTo(0, 0);
      });
      await page.waitForTimeout(120);
      await page.screenshot({ path: path.join(root, "evidence", "screenshots", "05-edge-synced.png"), fullPage: true });
      // Exercise the actual UI path with another verified mode, then restore the original default.
      await page.locator('[data-mode="9"]').click();
      await page.locator("#brightness").evaluate((el) => { el.value = "4"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      await page.locator("#speed").evaluate((el) => { el.value = "3"; el.dispatchEvent(new Event("input", { bubbles: true })); });
      const alternate = await page.evaluate(async () => {
        const api = window.lt104App;
        const ok = await api.applyDraft();
        return { ok, mode: api.state.draft.mode, brightness: api.state.draft.brightness, speed: api.state.draft.speed, fact: document.querySelector("#factLastSend").textContent, toast: document.querySelector(".toast:last-child")?.textContent || "" };
      });
      report.alternateSend = alternate;
      stage("alternate_send", alternate);
      await page.waitForTimeout(400);
      const restored = await page.evaluate(async () => {
        const api = window.lt104App;
        api.selectMode(5);
        api.state.draft.brightness = 6; api.state.draft.speed = 4; api.state.draft.direction = 0; api.state.draft.colorIndex = 0; api.state.draft.colorSelector = 0;
        const ok = await api.applyDraft();
        return { ok, fact: document.querySelector("#factLastSend").textContent };
      });
      report.restoreSend = restored;
      stage("restore_default_send", restored);
    }
  }
  report.finishedAt = new Date().toISOString();
  fs.writeFileSync(path.join(root, "evidence", "webhid-live.json"), JSON.stringify(report, null, 2));
} catch (error) {
  stage("fatal", { message: error.stack || String(error) });
  fs.writeFileSync(path.join(root, "evidence", "webhid-live.json"), JSON.stringify(report, null, 2));
  process.exitCode = 1;
} finally {
  await context.close();
}
