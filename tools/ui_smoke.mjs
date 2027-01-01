let chromium;
try { ({ chromium } = await import("playwright-core")); }
catch (_) { ({ chromium } = await import("../vendor/pw/node_modules/playwright-core/index.mjs")); }
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fs from "node:fs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = path.join(root, "evidence", "screenshots");
fs.mkdirSync(shots, { recursive: true });
const executablePath = process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe";
const browser = await chromium.launch({ executablePath, headless: true });
const errors = [];
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1020 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  page.on("pageerror", (error) => errors.push(`pageerror: ${error.message}`));
  page.on("console", (message) => { if (message.type() === "error") errors.push(`console: ${message.text()}`); });
  await page.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await page.waitForTimeout(700);

  assert.equal(await page.locator(".key").count(), 104);
  assert.equal(await page.locator(".mode-btn").count(), 19);
  assert.equal(await page.locator("#mode-option-21").count(), 0, "audio mode lives in the dedicated music tab");
  assert.equal(await page.locator(".profile-tab").count(), 3);
  assert.equal(await page.locator(".app-drawer .nav-item").count(), 4);
  assert.equal(await page.locator("#p2-tab-custom").count(), 0, "hidden-firmware per-key painting is removed");
  assert.equal(await page.locator(".app-drawer").getByText("逐键涂色").count(), 0);
  assert.equal(await page.locator(".hero").count(), 0, "landing hero removed in favor of sidebar workspace");
  assert.equal(await page.locator("#appFrame").getAttribute("data-active-view"), "light");
  assert.equal(await page.locator("#pageTitle").textContent(), "灯光模式");
  assert.equal(await page.locator(".brand-text strong").textContent(), "狼途104网页驱动");
  assert.equal(await page.locator(".brand-text small").textContent(), "DRIVER CENTER");
  assert.match(await page.locator(".brand-mark svg path").first().getAttribute("d"), /^M20 5H4/, "brand mark uses the Material Icons keyboard glyph");
  assert.equal(await page.locator("#nav-config small").textContent(), "JSON 导入导出");
  assert.equal((await page.locator("#nav-config").textContent()).includes("功能边界"), false);
  assert.equal(await page.locator(".drawer-foot").count(), 0);
  assert.equal(await page.locator(".site-footer a").count(), 4);
  assert.equal(await page.locator('.site-footer a[href="https://www.yfyw.top"]').textContent(), "亿方运维");
  assert.equal(await page.locator('.site-footer a[href="https://space.bilibili.com/413043448"]').textContent(), "小杨聊科技");
  assert.equal(await page.locator('.site-footer a[href="https://cnb.cool/InspireWorks/LT104-Webdriver"]').textContent(), "CNB");
  assert.equal(await page.locator('.site-footer a[href="https://github.com/XiaoYangTech/LT104-Webdriver"]').textContent(), "GitHub");
  const footerText = (await page.locator(".site-footer").textContent()).replace(/\s+/g, " ");
  assert.match(footerText, /项目开源地址：.*CNB.*GitHub.*欢迎点个 Star 支持一下/);
  assert.equal(await page.locator("#activeModeName").textContent(), "随波逐流");
  assert.match(await page.locator("#packetHex").textContent(), /^07 ff ff 04 05 03 00 00/);
  assert.equal(await page.locator("#draftBadge").textContent(), "未同步");
  const layoutBoxes = await page.evaluate(() => {
    const box = (selector) => document.querySelector(selector).getBoundingClientRect();
    const frame = box(".app-frame");
    const drawer = box(".app-drawer");
    const modes = box(".modes-panel");
    const lightMain = box(".light-main");
    return {
      scrollHeight: document.documentElement.scrollHeight,
      frameBottom: frame.bottom,
      drawerBottom: drawer.bottom,
      drawerHeight: drawer.height,
      modesBottom: modes.bottom,
      lightMainBottom: lightMain.bottom,
      viewportHeight: innerHeight,
    };
  });
  assert.ok(Math.abs(layoutBoxes.drawerBottom - layoutBoxes.frameBottom) <= 1, `sidebar must reach page bottom: drawer=${layoutBoxes.drawerBottom}, frame=${layoutBoxes.frameBottom}`);
  assert.ok(layoutBoxes.drawerHeight >= layoutBoxes.viewportHeight, "sidebar must be at least viewport height");
  assert.ok(Math.abs(layoutBoxes.modesBottom - layoutBoxes.lightMainBottom) <= 1, `mode card must fill to the right column bottom: modes=${layoutBoxes.modesBottom}, main=${layoutBoxes.lightMainBottom}`);
  const desktopOverflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(desktopOverflow <= 0, `desktop horizontal overflow ${desktopOverflow}`);
  await page.screenshot({ path: path.join(shots, "01-desktop-default.png"), fullPage: true });

  await page.locator('[data-mode="9"]').click();
  await page.locator("#brightness").evaluate((el) => { el.value = "3"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.locator("#speed").evaluate((el) => { el.value = "5"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.waitForTimeout(300);
  assert.equal(await page.locator("#activeModeName").textContent(), "点彩夺目");
  assert.equal(await page.locator("#brightnessValue").textContent(), "03");
  assert.equal(await page.locator("#speedValue").textContent(), "05");
  assert.match(await page.locator("#packetHex").textContent(), /^07 ff ff 08 02 04 00 00/);
  await page.screenshot({ path: path.join(shots, "02-desktop-confetti.png"), fullPage: true });

  await page.locator("#saveBtn").click();
  await page.locator('.profile-tab[data-index="1"]').click();
  assert.equal(await page.locator("#activeModeName").textContent(), "随波逐流");
  await page.locator('.profile-tab[data-index="0"]').click();
  assert.equal(await page.locator("#activeModeName").textContent(), "点彩夺目");
  assert.equal(await page.locator("#brightnessValue").textContent(), "03");
  assert.equal(await page.locator("#speedValue").textContent(), "05");

  await page.locator("#applyBtn").click();
  await page.waitForTimeout(100);
  assert.match(await page.locator(".toast").last().textContent(), /还没有连接键盘/);

  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
  const mobilePage = await mobile.newPage();
  mobilePage.on("pageerror", (error) => errors.push(`mobile pageerror: ${error.message}`));
  await mobilePage.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await mobilePage.waitForTimeout(500);
  assert.equal(await mobilePage.locator(".key").count(), 104);
  const mobileOverflow = await mobilePage.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(mobileOverflow <= 0, `mobile horizontal overflow ${mobileOverflow}`);
  await mobilePage.screenshot({ path: path.join(shots, "03-mobile.png"), fullPage: true });
  const capabilities = await page.evaluate(() => ({ webhid: "hid" in navigator, ua: navigator.userAgent, secure: isSecureContext }));
  assert.equal(capabilities.webhid, true);
  assert.equal(capabilities.secure, true);
  fs.writeFileSync(path.join(root, "evidence", "ui-smoke.json"), JSON.stringify({ ok: errors.length === 0, errors, capabilities, counts: { keys: 104, modes: 19, profiles: 3 }, layout: { ...layoutBoxes, sidebarReachesPageBottom: true, modeCardMatchesRightColumnBottom: true } }, null, 2));
  console.log(JSON.stringify({ ok: errors.length === 0, errors, capabilities, desktopOverflow, mobileOverflow }, null, 2));
  await mobile.close();
  await context.close();
} finally {
  await browser.close();
}
