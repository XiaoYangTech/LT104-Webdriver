import { chromium } from "../vendor/pw/node_modules/playwright-core/index.mjs";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const profile = path.join(root, "vendor", "edge-lt104-profile");
const executablePath = "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const context = await chromium.launchPersistentContext(profile, {
  executablePath, headless: false, viewport: { width: 1280, height: 900 },
  args: ["--no-first-run", "--no-default-browser-check", "--disable-features=msEdgeFirstRunExperience"],
});
const out = { keys: [], attempts: [] };
try {
  const page = context.pages()[0] || await context.newPage();
  await page.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  if (!(await page.evaluate(() => window.lt104App.state.connected))) {
    await page.locator("#connectBtn").click();
    for (let i = 0; i < 80; i += 1) {
      await page.waitForTimeout(250);
      if (await page.evaluate(() => window.lt104App.state.connected)) break;
    }
  }
  const info = await page.evaluate(async () => {
    const d = window.lt104App.state.device;
    if (!d) return { error: "not granted", titles: devices.map((x) => x.productName) };
    if (!d.opened) await d.open();
    const col = d.collections.find((c) => c.usagePage === 0xff01);
    const plain = (obj) => {
      const o = {};
      for (const key of Object.getOwnPropertyNames(Object.getPrototypeOf(obj)).concat(Object.keys(obj))) {
        if (key === "constructor") continue;
        try { const v = obj[key]; if (typeof v !== "function") o[key] = Array.isArray(v) ? v.map((x) => (x && typeof x === "object" ? JSON.parse(JSON.stringify(x)) : x)) : v; } catch (_) {}
      }
      return o;
    };
    return {
      productName: d.productName, opened: d.opened,
      reports: col.featureReports.map((r) => ({ keys: Object.keys(r), reportId: r.reportId, items: r.items.map(plain) })),
      outputReports: col.outputReports.map((r) => ({ keys: Object.keys(r), reportId: r.reportId, items: r.items.map(plain) })),
    };
  });
  out.deviceInfo = info;
  console.log(JSON.stringify(info, null, 2));
  const tries = [
    ["rid7_full64", 7, Array.from({ length: 64 }, (_, i) => [7, 255, 255, 4, 5, 3, 0, 0][i] ?? 0)],
    ["rid7_payload63", 7, Array.from({ length: 63 }, (_, i) => [255, 255, 4, 5, 3, 0, 0][i] ?? 0)],
    ["rid7_short8", 7, [7, 255, 255, 4, 5, 3, 0, 0]],
    ["rid7_short7", 7, [255, 255, 4, 5, 3, 0, 0]],
  ];
  for (const [name, reportId, data] of tries) {
    try {
      await page.evaluate(async ({ reportId, data }) => {
        const d = window.lt104App.state.device;
        if (!d.opened) await d.open();
        await d.sendFeatureReport(reportId, new Uint8Array(data));
      }, { reportId, data });
      out.attempts.push({ name, ok: true, length: data.length });
    } catch (e) {
      out.attempts.push({ name, ok: false, length: data.length, error: `${e.name}: ${e.message}` });
    }
  }
  console.log(JSON.stringify(out.attempts, null, 2));
  fs.writeFileSync(path.join(root, "evidence", "webhid-inspect.json"), JSON.stringify(out, null, 2));
} finally {
  await context.close();
}
