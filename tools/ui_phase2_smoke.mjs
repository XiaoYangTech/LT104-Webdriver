let chromium;
try { ({ chromium } = await import("playwright-core")); }
catch (_) { ({ chromium } = await import("../vendor/pw/node_modules/playwright-core/index.mjs")); }
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const shots = path.join(root, "evidence", "screenshots");
fs.mkdirSync(shots, { recursive: true });
const tmpDownloads = path.join(root, "vendor", "tmp", "pw-downloads");
fs.mkdirSync(tmpDownloads, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.EDGE_PATH || "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", headless: true, downloadsPath: tmpDownloads });
const errors = [];
const hex = (arr) => Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join(" ");
try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1020 } });
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push("pageerror: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  await page.addInitScript(() => {
    window.__sent = [];
    const device = {
      vendorId: 0x1a2c, productId: 0x8280, productName: "USB Gaming Keyboard", opened: false,
      collections: [{ usagePage: 0xff01, usage: 1, inputReports: [], outputReports: [], featureReports: [{ reportId: 7, items: [{ reportCount: 7, reportSize: 8 }] }] }],
      async open() { this.opened = true; },
      async close() { this.opened = false; },
      async sendFeatureReport(reportId, data) {
        const bytes = Array.from(new Uint8Array(data.buffer ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : data));
        window.__sent.push({ reportId, payload: bytes, native: [7, ...bytes] });
      },
    };
    Object.defineProperty(navigator, "hid", { value: {
      getDevices: async () => [device],
      requestDevice: async () => [device],
      addEventListener() {}, removeEventListener() {},
    }, configurable: true });
    class FakeAnalyser {
      constructor() { this.fftSize = 1024; this.smoothingTimeConstant = 0; }
      connect() {} disconnect() {}
      getFloatTimeDomainData(arr) { arr.fill(0); arr[0] = -0.5; }
    }
    window.AudioContext = class {
      createAnalyser() { return new FakeAnalyser(); }
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
      createGain() { return { gain: { value: 1 }, connect() {}, disconnect() {} }; }
      async resume() {} async close() {}
    };
    window.__display = { calls: 0, audioStopped: 0, videoStopped: 0 };
    Object.defineProperty(navigator, "mediaDevices", { value: {
      getDisplayMedia: async () => {
        window.__display.calls += 1;
        let audioStopped = false;
        let videoStopped = false;
        const audio = { kind: "audio", addEventListener() {}, stop() { if (!audioStopped) { audioStopped = true; window.__display.audioStopped += 1; } } };
        const video = { kind: "video", stop() { if (!videoStopped) { videoStopped = true; window.__display.videoStopped += 1; } } };
        return { getTracks: () => [audio, video], getAudioTracks: () => [audio], getVideoTracks: () => [video] };
      },
      getUserMedia: async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [{ stop() {}, addEventListener() {} }] }),
    }, configurable: true });
    window.confirm = () => true;
  });
  await page.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.querySelector("#connectionLabel")?.textContent === "LT104 已连接", null, { timeout: 15000 });
  await page.waitForTimeout(700);
  await page.addStyleTag({ content: ".skip-link, .toast-region { display: none !important; }" });
  assert.equal(await page.locator("#connectionLabel").textContent(), "LT104 已连接");
  assert.equal(await page.locator(".p2-tab").count(), 2, "only Music and Macros remain in the sidebar");
  assert.equal(await page.locator("#p2-tab-custom").count(), 0);
  assert.equal(await page.locator("[data-p2-tab='custom']").count(), 0);
  assert.equal(await page.locator(".p2-key").count(), 0);
  assert.equal(await page.locator("#studioPro").getAttribute("aria-label"), "音乐律动与宏功能");
  assert.equal(await page.locator("#appFrame").getAttribute("data-active-view"), "light", "lighting view is the default workspace");
  assert.equal(await page.locator(".hero").count(), 0, "landing hero is removed");

  // 1. Realtime audio amplitude with deterministic fake analyser
  await page.locator("#p2-tab-audio").click();
  await page.waitForFunction(() => document.querySelector("#appFrame").dataset.activeView === "phase2");
  assert.equal(await page.locator("#pageTitle").textContent(), "音乐律动");
  assert.equal(await page.locator("#drawerToggle").getAttribute("aria-expanded"), "false");
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); document.documentElement.classList.remove("keyboard-nav"); });
  assert.equal(await page.locator("#p2AudioBrightness").inputValue(), "6");
  assert.equal(await page.locator("#p2AudioSpeed").inputValue(), "4");
  await page.selectOption("#p2AudioBrightness", "4");
  await page.selectOption("#p2AudioSpeed", "3");
  await page.locator("#p2AudioStart").click();
  await page.waitForFunction(() => document.querySelector("#p2AudioLevel").textContent === "064", null, { timeout: 3000 });
  await page.waitForTimeout(160);
  let sent = await page.evaluate(() => window.__sent);
  assert.equal(await page.locator("#p2AudioSource").inputValue(), "system", "system audio is the default source");
  const displayState = await page.evaluate(() => window.__display);
  assert.equal(displayState.calls, 1, "getDisplayMedia called once for system audio");
  assert.equal(displayState.videoStopped, 1, "video track is stopped immediately");
  assert.match(await page.locator("#p2AudioStatus").textContent(), /音乐律动运行中 · 系统声音/);
  const modePacket = sent.find((s) => hex(s.native.slice(0, 8)) === "07 ff ff 14 03 02 00 00");
  assert.ok(modePacket, "mode 21 entered with brightness 4 and speed 3");
  const audioFrames = sent.filter((s) => hex(s.native.slice(0, 6)) === "07 23 45 67 89 01");
  assert.ok(audioFrames.length >= 3, `expected several audio frames, got ${audioFrames.length}`);
  assert.ok(audioFrames.every((s) => s.native[6] === 64 && s.native[7] === 0));
  await page.screenshot({ path: path.join(shots, "07-phase2-audio.png"), fullPage: true });
  await page.locator("#p2AudioStop").click();
  await page.waitForTimeout(180);
  sent = await page.evaluate(() => window.__sent);
  assert.equal(hex(sent.at(-2).native.slice(0, 8)), "07 23 45 67 89 01 00 00");
  assert.equal(hex(sent.at(-1).native.slice(0, 8)), "07 ff ff 04 05 03 00 00");
  assert.equal(await page.evaluate(() => window.__display.audioStopped), 1, "shared audio track stopped when leaving music mode");

  // Shared screen/window without an audio track is rejected with a useful hint and no HID traffic.
  const beforeNoAudio = sent.length;
  await page.evaluate(() => {
    window.__realDisplayMedia = navigator.mediaDevices.getDisplayMedia;
    navigator.mediaDevices.getDisplayMedia = async () => ({ getTracks: () => [{ stop() {} }], getAudioTracks: () => [], getVideoTracks: () => [] });
  });
  await page.locator("#p2AudioStart").click();
  await page.waitForFunction(() => document.querySelector("#p2AudioStatus").dataset.state === "error");
  assert.match(await page.locator("#p2AudioStatus").textContent(), /共享流中没有音频轨道/);
  assert.equal(await page.locator("#p2AudioStart").isDisabled(), false);
  assert.equal(await page.evaluate(() => window.__sent.length), beforeNoAudio, "no HID report when shared stream has no audio");
  await page.evaluate(() => { navigator.mediaDevices.getDisplayMedia = window.__realDisplayMedia; });

  // 2. Macro + builtin + remap, validate exact outbound reports
  await page.locator("#p2-tab-macros").click();
  assert.equal(await page.locator("#pageTitle").textContent(), "宏与改键");
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); document.documentElement.classList.remove("keyboard-nav"); });
  await page.selectOption("#p2ActionKey", "41"); // Esc 0x29
  await page.fill("#p2MacroRepeat", "3");
  await page.selectOption("#p2MacroStepKey", "4"); // A 0x04
  await page.fill("#p2MacroHold", "30");
  await page.fill("#p2MacroGap", "20");
  await page.locator("#p2AddStep").click();
  await page.locator("#p2AddAction").click();
  await page.selectOption("#p2ActionKind", "builtin");
  await page.selectOption("#p2ActionKey", "58"); // F1 0x3a
  await page.selectOption("#p2BuiltinId", "1");
  await page.locator("#p2AddAction").click();
  await page.selectOption("#p2ActionKind", "remap");
  await page.selectOption("#p2ActionKey", "20"); // T 0x14
  await page.selectOption("#p2RemapTarget", "30"); // 1! 0x1e
  await page.locator("#p2AddAction").click();
  assert.equal(await page.locator(".p2-action-row").count(), 3);
  assert.match(await page.locator("#p2MacroPreview").textContent(), /共 21 个 Feature 报告/);
  const before = await page.evaluate(() => window.__sent.length);
  await page.locator("#p2WriteMacros").click();
  await page.waitForFunction(() => document.querySelector("#p2MacroStatus").dataset.state === "ok", null, { timeout: 5000 });
  sent = await page.evaluate(() => window.__sent);
  const cfg = sent.slice(before);
  assert.equal(cfg.length, 21);
  assert.equal(hex(cfg[0].native.slice(0, 8)), "07 01 23 45 67 00 00 00");
  assert.equal(hex(cfg[1].native.slice(0, 8)), "07 88 00 00 29 03 04 03");
  assert.equal(hex(cfg[17].native.slice(0, 8)), "07 ab cd ef 00 00 00 00");
  assert.equal(hex(cfg[18].native.slice(0, 8)), "07 76 54 32 10 00 00 00");
  assert.equal(hex(cfg[19].native.slice(0, 8)), "07 99 14 00 00 00 00 00");
  assert.equal(hex(cfg[20].native.slice(0, 8)), "07 fe dc ba 00 00 00 00");
  assert.ok(cfg.every((s) => s.reportId === 7 && s.payload.length === 7));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("lt104.phase2.actions.v1")));
  assert.equal(saved.actions.length, 3);
  assert.equal(saved.actions[0].events.length, 2);
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); document.documentElement.classList.remove("keyboard-nav"); });
  await page.screenshot({ path: path.join(shots, "08-phase2-macros.png"), fullPage: true });

  // 3. Local JSON backup: export, mutate local state, import restores; malformed import is atomic and sends no HID.
  await page.locator("#nav-config").click();
  await page.waitForFunction(() => document.querySelector("#appFrame").dataset.activeView === "config");
  assert.equal(await page.locator("#pageTitle").textContent(), "配置与备份");
  assert.equal(await page.locator("#pageSubtitle").textContent(), "本地方案与 JSON 备份");
  assert.equal(await page.locator("text=功能边界").count(), 0);
  assert.equal(await page.locator("text=功能与验证边界").count(), 0);
  const [download] = await Promise.all([page.waitForEvent("download"), page.locator("#p2ExportBackup").click()]);
  assert.match(download.suggestedFilename(), /^lt104-backup-.*\.json$/);
  const backupPath = await download.path();
  const backupText = fs.readFileSync(backupPath, "utf8");
  const backup = JSON.parse(backupText);
  assert.equal(backup.format, "lt104-web-driver-backup");
  assert.equal(backup.version, 1);
  assert.deepEqual(backup.device, { vendorId: 0x1a2c, productId: 0x8280, product: "LT104" });
  assert.equal(backup.data.light.version, 1);
  assert.equal(backup.data.light.profiles.length, 3);
  assert.equal(backup.data.light.active, 0);
  assert.equal("custom" in backup.data.phase2, false, "removed per-key mask is not exported");
  assert.deepEqual(Object.keys(backup.data.phase2).sort(), ["actions", "steps"]);
  assert.equal(backup.data.phase2.actions.length, 3);
  assert.equal(backup.data.phase2.actions[0].kind, "macro");
  assert.equal("keyName" in backup.data.phase2.actions[0], false, "export uses canonical wire-relevant fields");
  assert.match(await page.locator("#p2BackupStatus").textContent(), /已导出：3 个动作 \/ 3 套灯效/);

  await page.evaluate(() => window.lt104App.selectProfile(1));
  assert.equal(await page.evaluate(() => window.lt104App.state.profileIndex), 1);
  await page.locator("#p2-tab-macros").click();
  await page.locator("#p2ClearMacros").click();
  assert.equal(await page.locator(".p2-action-row").count(), 0);
  await page.locator("#nav-config").click();
  await page.waitForFunction(() => document.querySelector("#appFrame").dataset.activeView === "config");
  const sentBeforeImport = await page.evaluate(() => window.__sent.length);
  await page.locator("#p2ImportFile").setInputFiles(backupPath);
  await page.waitForFunction(() => document.querySelector("#p2BackupStatus").dataset.state === "ok");
  const sentAfterImport = await page.evaluate(() => window.__sent.length);
  assert.equal(sentAfterImport, sentBeforeImport, "import is local-only and sends no HID reports");
  assert.match(await page.locator("#p2BackupStatus").textContent(), /已导入本地备份：3 个动作 \/ 3 套灯效/);
  assert.equal(await page.evaluate(() => window.lt104App.state.profileIndex), 0, "light profile selection restored");
  assert.equal(await page.evaluate(() => window.lt104App.state.store.profiles.length), 3);
  assert.equal(await page.evaluate(() => window.lt104App.state.draft.mode), backup.data.light.profiles[0].settings.mode);
  const restoredActions = await page.evaluate(() => JSON.parse(localStorage.getItem("lt104.phase2.actions.v1")).actions.length);
  assert.equal(restoredActions, 3);
  await page.waitForTimeout(320);
  await page.screenshot({ path: path.join(shots, "10-phase2-backup.png"), fullPage: true });
  await page.locator("#p2-tab-macros").click();
  assert.equal(await page.locator(".p2-action-row").count(), 3);

  // 4. Invalid backup: macro draft is bad, so the light preset change inside the same file must not apply.
  const bad = JSON.parse(backupText);
  bad.data.light.active = 2;
  bad.data.phase2.actions[0].steps = [];
  const badPath = path.join(root, "vendor", "tmp", "invalid-backup.json");
  fs.writeFileSync(badPath, JSON.stringify(bad));
  await page.locator("#nav-config").click();
  await page.evaluate(() => window.lt104App.selectProfile(1));
  const sentBeforeBad = await page.evaluate(() => window.__sent.length);
  await page.locator("#p2ImportFile").setInputFiles(badPath);
  await page.waitForFunction(() => document.querySelector("#p2BackupStatus").dataset.state === "error");
  assert.match(await page.locator("#p2BackupStatus").textContent(), /导入失败，原配置未改动/);
  assert.equal(await page.evaluate(() => window.lt104App.state.profileIndex), 1, "bad backup must not partially switch light profile");
  assert.equal(await page.locator(".p2-action-row").count(), 3);
  assert.equal(await page.evaluate(() => window.__sent.length), sentBeforeBad);
  await page.evaluate(() => window.lt104App.selectProfile(0));

  // 5. Mobile layout still fits
  const mobile = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mp = await mobile.newPage();
  mp.on("pageerror", (e) => errors.push("mobile pageerror: " + e.message));
  await mp.goto("http://127.0.0.1:8765/", { waitUntil: "networkidle" });
  await mp.waitForTimeout(500);
  await mp.locator("#drawerToggle").click();
  assert.equal(await mp.locator("#drawerToggle").getAttribute("aria-expanded"), "true");
  await mp.locator("#p2-tab-audio").click();
  await mp.waitForFunction(() => document.querySelector("#appFrame").dataset.activeView === "phase2");
  assert.equal(await mp.locator("#drawerToggle").getAttribute("aria-expanded"), "false");
  const overflow = await mp.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(overflow <= 0, `mobile overflow ${overflow}`);
  assert.equal(await mp.locator(".p2-key").count(), 0);
  await mp.screenshot({ path: path.join(shots, "09-phase2-mobile.png"), fullPage: true });
  await mobile.close();

  const report = {
    ok: errors.length === 0, errors, overflow,
    design: "left navigation drawer + Material Design 2 workspace; landing hero removed; per-key painting removed",
    audio: { framesObserved: audioFrames.length, levelForPeak0_5_gain1: 64, modePacket: "07 ff ff 14 03 02 00 00", musicBrightness: 4, musicSpeed: 3, source: "system via getDisplayMedia", displayCalls: displayState.calls, videoTrackStopped: displayState.videoStopped, noAudioRejected: true },
    macros: { reports: 21, savedActions: 3, start: "07 01 23 45 67 00 00 00", data: "07 88 00 00 29 03 04 03", commit: "07 ab cd ef 00 00 00 00", sync: "07 76 54 32 10 00 00 00", pair: "07 99 14 00 00 00 00 00", end: "07 fe dc ba 00 00 00 00" },
    backup: { exportedActions: 3, restoredActions: 3, lightProfiles: 3, legacyCustomOmitted: true, invalidRejectedAtomically: true, hidReportsDuringImport: sentAfterImport - sentBeforeImport },
    note: "UI test uses deterministic WebHID and AudioContext fixtures; it does not claim physical keyboard behavior.",
  };
  fs.writeFileSync(path.join(root, "evidence", "ui-phase2-smoke.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ ok: report.ok, errors, sidebarTabs: 2, audioFrames: audioFrames.length, macroReports: 21, backup: report.backup, overflow }, null, 2));
  await context.close();
} finally { await browser.close(); }
