/* LT104 studio: audio-reactive amplitude and macro/keymap upload. */
(function () {
  "use strict";
  const P = window.LT104Protocol;
  const P2 = window.LT104Phase2;
  const APP = window.lt104App;
  const LAYOUT = window.LT104_LAYOUT || [];
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const MACRO_KEY = "lt104.phase2.actions.v1";

  function usageOf(item) {
    // XML typo: Up and Right Arrow both carry code 0x52. USB HID Right Arrow is 0x4F.
    if (item.name === "→" && item.code === "0x52") return 0x4f;
    return parseInt(item.code, 16);
  }
  const keys = LAYOUT.map((item, index) => ({ ...item, index, usage: usageOf(item) }));
  const selectable = keys.filter((k) => k.name !== "Fn" && k.usage !== 0);
  const byUsage = new Map(keys.map((k) => [k.usage, k]));
  const keyName = (usage) => (byUsage.get(usage) ? byUsage.get(usage).name : `0x${usage.toString(16)}`);
  const fmtHex = (v) => "0x" + v.toString(16).padStart(2, "0").toUpperCase();

  function loadJson(key, fallback) {
    try {
      const v = JSON.parse(localStorage.getItem(key));
      return v && typeof v === "object" ? v : fallback;
    } catch (_) { return fallback; }
  }
  function saveJson(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (_) { /* memory only */ }
  }

  const state = {
    tab: "audio",
    audio: { running: false, file: null, ctx: null, stream: null, source: null, monitor: null, element: null, objectUrl: null, analyser: null, timer: 0 },
    actions: (() => {
      const a = loadJson(MACRO_KEY, { actions: [], steps: [] });
      let actions = [];
      let steps = [];
      try { actions = P2.normalizeActionList(Array.isArray(a.actions) ? a.actions : []); } catch (_) { actions = []; }
      try { steps = P2.normalizeStepsDraft(Array.isArray(a.steps) ? a.steps : []); } catch (_) { steps = []; }
      return { actions, steps };
    })(),
  };

  const dom = {};
  function cache() {
    [
      "p2AudioSource", "p2AudioFile", "p2AudioFileRow", "p2AudioFileName", "p2AudioMode", "p2AudioRate", "p2AudioGain", "p2AudioGainValue", "p2AudioBrightness", "p2AudioSpeed", "p2AudioStart", "p2AudioStop", "p2AudioMeterFill", "p2AudioLevel", "p2AudioStatus",
      "p2ActionKind", "p2ActionKey", "p2MacroRepeat", "p2MacroHold", "p2MacroGap", "p2MacroStepKey", "p2AddStep", "p2StepList", "p2BuiltinId", "p2RemapTarget", "p2AddAction", "p2MacroList", "p2MacroStatus", "p2MacroPreview", "p2WriteMacros", "p2ClearMacros", "p2MacroCount",
      "p2KindMacro", "p2KindBuiltin", "p2KindRemap",
      "p2ExportBackup", "p2ImportBackup", "p2ImportFile", "p2BackupStatus",
    ].forEach((id) => { dom[id] = document.getElementById(id); });
  }

  function connected() { return !!(APP && APP.state && APP.state.connected); }
  function requireConnected(label) {
    if (connected()) return true;
    APP.showToast("还没有连接键盘", `先点右上角“连接键盘”，再使用${label}。`, "warn");
    return false;
  }
  async function sendNative(native) { return APP.sendPacket(native); }
  function refreshConnection() {
    if (!connected() && state.audio.running) stopAudio(false);
    $$(".p2-needs-device").forEach((el) => { el.disabled = !connected(); });
  }

  /* ---------------- tabs ---------------- */
  function setTab(tab, notify) {
    state.tab = tab;
    $$(".p2-tab").forEach((b) => {
      const active = b.dataset.p2Tab === tab;
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
    });
    $$(".p2-pane").forEach((p) => { p.hidden = p.id !== `p2-pane-${tab}`; });
    if (notify !== false) window.dispatchEvent(new CustomEvent("lt104:phase2-tab", { detail: { tab } }));
  }

  /* ---------------- realtime audio ---------------- */
  function audioStatus(text, kind) { dom.p2AudioStatus.textContent = text; dom.p2AudioStatus.dataset.state = kind || ""; }
  function setMeter(level) {
    dom.p2AudioMeterFill.style.width = `${Math.max(0, Math.min(100, (level / 255) * 100))}%`;
    dom.p2AudioLevel.textContent = String(level).padStart(3, "0");
  }
  function fillSelect(el, items) {
    const frag = document.createDocumentFragment();
    for (const [value, label] of items) {
      const opt = document.createElement("option");
      opt.value = String(value); opt.textContent = label; frag.append(opt);
    }
    el.append(frag);
  }
  function setupAudioControls() {
    fillSelect(dom.p2AudioMode, [[1, "音乐模式 1"], [2, "音乐模式 2"]]);
    fillSelect(dom.p2AudioRate, [[20, "20 Hz（稳妥）"], [33, "33 Hz（原版默认间隔）"], [50, "50 Hz（更灵敏）"]]);
    fillSelect(dom.p2AudioBrightness, [[1, "1 档"], [2, "2 档"], [3, "3 档"], [4, "4 档"], [5, "5 档"], [6, "6 档（最亮）"]]);
    fillSelect(dom.p2AudioSpeed, [[1, "1 档（最慢）"], [2, "2 档"], [3, "3 档"], [4, "4 档"], [5, "5 档（最快）"]]);
    dom.p2AudioRate.value = "33";
    dom.p2AudioSource.value = "system";
    dom.p2AudioBrightness.value = String(APP.state.draft.brightness || 6);
    dom.p2AudioSpeed.value = String(APP.state.draft.speed || 4);
    dom.p2AudioSource.addEventListener("change", () => {
      const isFile = dom.p2AudioSource.value === "file";
      dom.p2AudioFileRow.hidden = !isFile;
    });
    dom.p2AudioFile.addEventListener("change", () => {
      state.audio.file = dom.p2AudioFile.files && dom.p2AudioFile.files[0] ? dom.p2AudioFile.files[0] : null;
      dom.p2AudioFileName.textContent = state.audio.file ? state.audio.file.name : "未选择音频文件";
    });
    dom.p2AudioGain.addEventListener("input", () => { dom.p2AudioGainValue.textContent = Number(dom.p2AudioGain.value).toFixed(1); });
    dom.p2AudioStart.addEventListener("click", startAudio);
    dom.p2AudioStop.addEventListener("click", () => stopAudio(true));
  }
  async function startAudio() {
    if (!requireConnected("音乐律动")) return;
    if (state.audio.running) return;
    const sourceKind = dom.p2AudioSource.value;
    if (sourceKind === "file" && !state.audio.file) {
      audioStatus("请先选择一个本地音频文件。", "error"); APP.showToast("还没有音频文件", "选择本地音频文件后即可用同一信号驱动键盘与网页。", "warn"); return;
    }
    if (sourceKind === "system" && !(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia)) {
      audioStatus("当前浏览器没有共享音频采集能力；请使用桌面版 Edge / Chrome，或改用本地音频文件。", "error");
      APP.showToast("浏览器不支持共享音频", "请使用桌面版 Edge / Chrome，或切换为本地音频文件。", "warn"); return;
    }
    if (sourceKind === "mic" && !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)) {
      audioStatus("当前浏览器没有麦克风采集能力。", "error"); APP.showToast("浏览器不支持麦克风", "请改用系统声音或本地音频文件作为信号源。", "warn"); return;
    }
    const AudioCtor = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtor) { audioStatus("当前浏览器不支持 Web Audio。", "error"); return; }
    dom.p2AudioStart.disabled = true;
    const audioMode = Number(dom.p2AudioMode.value);
    const gain = Number(dom.p2AudioGain.value);
    const rate = Number(dom.p2AudioRate.value);
    const musicBrightness = Number(dom.p2AudioBrightness.value);
    const musicSpeed = Number(dom.p2AudioSpeed.value);
    try {
      // Capture must be requested inside the click gesture before other awaits.
      if (sourceKind === "system") {
        audioStatus("请在共享弹窗中选择屏幕或标签页，并勾选“共享系统音频 / 标签页音频”…", "busy");
        const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
        const audioTracks = typeof displayStream.getAudioTracks === "function" ? displayStream.getAudioTracks() : [];
        if (!audioTracks.length) {
          try { displayStream.getTracks().forEach((track) => track.stop()); } catch (_) {}
          throw new Error("共享流中没有音频轨道，请在共享弹窗勾选“共享系统音频 / 标签页音频”");
        }
        if (typeof displayStream.getVideoTracks === "function") {
          displayStream.getVideoTracks().forEach((track) => { try { track.stop(); } catch (_) {} });
        }
        Object.assign(state.audio, { stream: displayStream });
        const track = audioTracks[0];
        if (track && typeof track.addEventListener === "function") {
          track.addEventListener("ended", () => {
            if (state.audio.running) {
              stopAudio(true).then(() => audioStatus("系统音频共享已结束，已停止律动并恢复主灯效。", ""));
            }
          }, { once: true });
        }
      } else if (sourceKind === "mic") {
        audioStatus("正在请求麦克风采集…", "busy");
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
        Object.assign(state.audio, { stream });
        const track = typeof stream.getAudioTracks === "function" ? stream.getAudioTracks()[0] : null;
        if (track && typeof track.addEventListener === "function") {
          track.addEventListener("ended", () => {
            if (state.audio.running) {
              stopAudio(true).then(() => audioStatus("麦克风采集已结束，已停止律动并恢复主灯效。", ""));
            }
          }, { once: true });
        }
      }
      // Enter the firmware's audio rhythm mode first.
      const music = P.buildLightPacket({ ...APP.state.draft, mode: 21, brightness: musicBrightness, speed: musicSpeed });
      await sendNative(music);
      const ctx = new AudioCtor();
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.25;
      let source;
      if (sourceKind === "file") {
        const objectUrl = URL.createObjectURL(state.audio.file);
        const element = new Audio(objectUrl);
        element.loop = true;
        element.crossOrigin = "anonymous";
        Object.assign(state.audio, { element, objectUrl });
        source = ctx.createMediaElementSource(element);
        source.connect(analyser);
        analyser.connect(ctx.destination);
        await ctx.resume();
        await element.play();
      } else {
        source = ctx.createMediaStreamSource(state.audio.stream);
        source.connect(analyser);
        // A zero-gain sink keeps the analyser graph pulled without feeding mic/system audio back to speakers.
        const monitor = typeof ctx.createGain === "function" ? ctx.createGain() : null;
        if (monitor) {
          monitor.gain.value = 0;
          analyser.connect(monitor);
          monitor.connect(ctx.destination);
          Object.assign(state.audio, { monitor });
        }
        await ctx.resume();
      }
      Object.assign(state.audio, { ctx, source, analyser, running: true });
      dom.p2AudioStart.disabled = true;
      dom.p2AudioStop.disabled = false;
      const sourceLabel = sourceKind === "system" ? "系统声音" : sourceKind === "mic" ? "麦克风" : "本地音频";
      audioStatus(`音乐律动运行中 · ${sourceLabel} · 模式 ${audioMode} · 亮度 ${musicBrightness} · 速度 ${musicSpeed} · 增益 ×${gain.toFixed(1)} · ${rate} Hz`, "ok");
      const data = new Float32Array(analyser.fftSize);
      const tick = async () => {
        if (!state.audio.running) return;
        if (!connected()) { await stopAudio(false); return; }
        try {
          analyser.getFloatTimeDomainData(data);
          let peak = 0;
          for (let i = 0; i < data.length; i += 1) { const v = Math.abs(data[i]); if (v > peak) peak = v; }
          const abs16 = Math.min(32768, Math.round(peak * 32768));
          const level = P2.audioLevel(abs16, gain);
          setMeter(level);
          await sendNative(P2.audioPacket(audioMode, level));
          if (state.audio.running) state.audio.timer = setTimeout(tick, Math.max(8, Math.round(1000 / rate)));
        } catch (err) {
          audioStatus(`幅度帧发送失败：${err && err.message ? err.message : err}`, "error");
          await stopAudio(false);
        }
      };
      tick();
    } catch (err) {
      const name = err && err.name;
      let reason = String(err && err.message ? err.message : err);
      if (sourceKind === "system" && (name === "NotAllowedError" || name === "AbortError")) {
        reason = "未取得共享音频（已取消共享，或没有勾选共享音频）";
      }
      audioStatus(`启动失败：${reason}`, "error");
      const detail = sourceKind === "system"
        ? "在共享弹窗里选择“整个屏幕”或标签页，并勾选“共享系统音频 / 标签页音频”；也可以改用本地音频文件。"
        : sourceKind === "mic"
          ? "请确认已允许浏览器使用麦克风，或改用系统声音 / 本地音频文件。"
          : "请确认已连接键盘，并选择可播放的本地音频文件。";
      APP.showToast("音乐律动没有启动", detail, sourceKind === "file" ? "error" : "warn");
      await cleanupAudio();
      dom.p2AudioStart.disabled = !connected();
      dom.p2AudioStop.disabled = true;
    }
  }
  async function cleanupAudio() {
    const a = state.audio;
    a.running = false;
    clearTimeout(a.timer);
    a.timer = 0;
    if (a.stream) { try { a.stream.getTracks().forEach((t) => t.stop()); } catch (_) {} }
    if (a.element) { try { a.element.pause(); } catch (_) {} }
    if (a.source) { try { a.source.disconnect(); } catch (_) {} }
    if (a.monitor) { try { a.monitor.disconnect(); } catch (_) {} }
    if (a.analyser) { try { a.analyser.disconnect(); } catch (_) {} }
    if (a.ctx) { try { await a.ctx.close(); } catch (_) {} }
    if (a.objectUrl) { try { URL.revokeObjectURL(a.objectUrl); } catch (_) {} }
    Object.assign(a, { ctx: null, stream: null, source: null, monitor: null, element: null, objectUrl: null, analyser: null });
  }
  async function stopAudio(restore) {
    if (!state.audio.running && !state.audio.ctx) return;
    state.audio.running = false;
    clearTimeout(state.audio.timer);
    try { if (connected()) await sendNative(P2.audioPacket(Number(dom.p2AudioMode.value), 0)); } catch (_) {}
    await cleanupAudio();
    dom.p2AudioStart.disabled = !connected();
    dom.p2AudioStop.disabled = true;
    setMeter(0);
    audioStatus("已停止律动。", "");
    if (restore && connected()) {
      try { await APP.applyDraft(); audioStatus("已停止律动，并恢复主面板当前灯效。", "ok"); } catch (_) {}
    }
  }

  /* ---------------- macro / remap builder ---------------- */
  function macroStatus(text, kind) { dom.p2MacroStatus.textContent = text; dom.p2MacroStatus.dataset.state = kind || ""; }
  function fillKeySelect(el, excludeFn) {
    const frag = document.createDocumentFragment();
    const seen = new Set();
    for (const k of selectable) {
      if (seen.has(k.usage)) continue;
      seen.add(k.usage);
      const opt = document.createElement("option");
      opt.value = String(k.usage);
      opt.textContent = `${k.name} · ${fmtHex(k.usage)}`;
      frag.append(opt);
    }
    el.append(frag);
  }
  function setupMacroControls() {
    fillKeySelect(dom.p2ActionKey);
    fillKeySelect(dom.p2MacroStepKey);
    fillKeySelect(dom.p2RemapTarget);
    fillSelect(dom.p2BuiltinId, Object.entries(P2.BUILTIN_NAMES).map(([id, name]) => [id, `${id} · ${name}`]));
    dom.p2ActionKind.addEventListener("change", renderKindFields);
    dom.p2AddStep.addEventListener("click", addStep);
    dom.p2AddAction.addEventListener("click", addAction);
    dom.p2WriteMacros.addEventListener("click", writeMacros);
    dom.p2ClearMacros.addEventListener("click", () => {
      state.actions.actions = [];
      saveActions(); renderActions();
      macroStatus("动作列表已清空（尚未写入键盘）。点击“写入宏 / 改键”发送 21 个报告的空配置，对应官方“重置键盘数据”的键盘侧动作。", "");
    });
    renderKindFields();
    renderSteps();
    renderActions();
  }
  function renderKindFields() {
    const kind = dom.p2ActionKind.value;
    dom.p2KindMacro.hidden = kind !== "macro";
    dom.p2KindBuiltin.hidden = kind !== "builtin";
    dom.p2KindRemap.hidden = kind !== "remap";
  }
  function addStep() {
    if (state.actions.steps.length >= 15) { macroStatus("每个宏最多 15 个按键步骤（30 个按下/释放事件）。", "error"); return; }
    const usage = Number(dom.p2MacroStepKey.value);
    const holdMs = Math.max(0, Math.min(31000, Math.round(Number(dom.p2MacroHold.value) || 0)));
    const gapMs = Math.max(0, Math.min(31000, Math.round(Number(dom.p2MacroGap.value) || 0)));
    state.actions.steps.push({ usage, holdMs, gapMs });
    saveActions();
    renderSteps();
  }
  function renderSteps() {
    dom.p2StepList.replaceChildren();
    if (!state.actions.steps.length) {
      const empty = document.createElement("li");
      empty.className = "p2-empty";
      empty.textContent = "还没有宏步骤。选择按键，设置按住/间隔毫秒后添加。";
      dom.p2StepList.append(empty);
      return;
    }
    state.actions.steps.forEach((s, i) => {
      const li = document.createElement("li");
      const text = document.createElement("span");
      text.textContent = `${i + 1}. ${keyName(s.usage)} ${fmtHex(s.usage)} · 按住 ${s.holdMs} ms · 间隔 ${s.gapMs} ms`;
      const del = document.createElement("button");
      del.type = "button"; del.className = "p2-x"; del.textContent = "×"; del.setAttribute("aria-label", `删除步骤 ${i + 1}`);
      del.addEventListener("click", () => { state.actions.steps.splice(i, 1); saveActions(); renderSteps(); });
      li.append(text, del); dom.p2StepList.append(li);
    });
  }
  function addAction() {
    if (state.actions.actions.length >= P2.MAX_ACTIONS) { macroStatus("最多 12 个动作槽；请先删除一个动作。", "error"); return; }
    const kind = dom.p2ActionKind.value;
    const keyCode = Number(dom.p2ActionKey.value);
    if (state.actions.actions.some((a) => a.keyCode === keyCode)) { macroStatus(`触发键 ${keyName(keyCode)} 已有动作，请换一个键。`, "error"); return; }
    let action;
    try {
      if (kind === "macro") {
        if (!state.actions.steps.length) throw new RangeError("宏至少需要一个按键步骤");
        const repeat = Math.round(Number(dom.p2MacroRepeat.value));
        if (!Number.isInteger(repeat) || repeat < 1 || repeat > 255) throw new RangeError("重复次数必须为 1..255");
        const steps = state.actions.steps.map((s) => ({ ...s }));
        const events = P2.macroEventsFromSteps(steps);
        P2.encodeMacroSlot(keyCode, repeat, events);
        action = { kind, keyCode, keyName: keyName(keyCode), repeat, steps, events };
      } else if (kind === "builtin") {
        const builtinId = Number(dom.p2BuiltinId.value);
        P2.encodeBuiltinSlot(keyCode, builtinId);
        action = { kind, keyCode, keyName: keyName(keyCode), builtinId, builtinName: P2.BUILTIN_NAMES[builtinId] };
      } else {
        const targetUsage = Number(dom.p2RemapTarget.value);
        if (targetUsage === keyCode) throw new RangeError("源按键与目标按键相同，无需重映射");
        P2.buildConfigSequence([{ kind: "remap", keyCode, targetUsage }]);
        action = { kind, keyCode, keyName: keyName(keyCode), targetUsage, targetName: keyName(targetUsage) };
      }
      state.actions.actions.push(action);
      state.actions.steps = [];
      saveActions(); renderSteps(); renderActions();
      macroStatus("已加入动作列表（尚未写入键盘）。", "ok");
    } catch (err) { macroStatus(String(err.message || err), "error"); }
  }
  function saveActions() { saveJson(MACRO_KEY, state.actions); }
  function renderActions() {
    dom.p2MacroList.replaceChildren();
    const list = state.actions.actions;
    dom.p2MacroCount.textContent = `${list.length} / ${P2.MAX_ACTIONS} 动作`;
    if (!list.length) {
      const li = document.createElement("li"); li.className = "p2-empty";
      li.textContent = "动作列表为空。右侧预览会显示一份 21 报告的空配置（用于清除键盘侧自定义动作）。";
      dom.p2MacroList.append(li);
    }
    let slotNo = 0;
    list.forEach((a, i) => {
      if (a.kind !== "remap") slotNo += 1;
      const li = document.createElement("li"); li.className = "p2-action-row";
      const badge = document.createElement("span"); badge.className = "p2-badge";
      badge.textContent = a.kind === "macro" ? "宏" : a.kind === "builtin" ? "快捷" : "改键";
      const body = document.createElement("div"); body.className = "p2-action-text";
      const title = document.createElement("strong"); title.textContent = `${a.keyName || keyName(a.keyCode)} → ${a.kind === "macro" ? `执行 ${a.steps.length} 步宏 ×${a.repeat}` : a.kind === "builtin" ? (a.builtinName || P2.BUILTIN_NAMES[a.builtinId]) : `${a.targetName || keyName(a.targetUsage)}`}`;
      const sub = document.createElement("small"); sub.textContent = a.kind === "macro" ? a.steps.map((s) => `${keyName(s.usage)}(${s.holdMs}/${s.gapMs}ms)`).join(" → ") : a.kind === "builtin" ? `宏槽 #${slotNo} · 内置快捷 ID ${a.builtinId}` : `0x99 配对块 · ${fmtHex(a.keyCode)} → ${fmtHex(a.targetUsage)}`;
      body.append(title, sub);
      const del = document.createElement("button"); del.type = "button"; del.className = "p2-x"; del.textContent = "×"; del.setAttribute("aria-label", `删除动作 ${i + 1}`);
      del.addEventListener("click", () => { list.splice(i, 1); saveActions(); renderActions(); });
      li.append(badge, body, del); dom.p2MacroList.append(li);
    });
    updatePreview();
    refreshConnection();
  }
  function updatePreview() {
    try {
      const cfg = P2.buildConfigSequence(state.actions.actions);
      dom.p2MacroPreview.textContent = [
        `动作槽 ${cfg.summary.slots}/12 · 重映射 ${cfg.summary.remaps}/12 · 共 ${cfg.summary.reports} 个 Feature 报告（每个 64 字节原生 / 7 字节 WebHID 载荷）`,
        "",
        `[0] 起始  ${P2.hex(cfg.packets[0], 16)}`,
        `[1] 0x88  ${P2.hex(cfg.packets[1], 16)}`,
        `… 16 个 0x88 数据报告（每 24 字节插入 07 88，切成 16×64B）…`,
        `[17] 提交  ${P2.hex(cfg.packets[17], 16)}`,
        `[18] 同步  ${P2.hex(cfg.packets[18], 16)}`,
        `[19] 配对  ${P2.hex(cfg.packets[19], 16)}`,
        `[20] 结束  ${P2.hex(cfg.packets[20], 16)}`,
      ].join("\n");
    } catch (err) { dom.p2MacroPreview.textContent = `无法生成预览：${err.message || err}`; }
  }
  async function writeMacros() {
    if (!requireConnected("宏 / 改键写入")) return;
    if (state.audio.running) await stopAudio(false);
    let cfg;
    try { cfg = P2.buildConfigSequence(state.actions.actions); }
    catch (err) { macroStatus(String(err.message || err), "error"); return; }
    const n = state.actions.actions.length;
    const msg = n === 0
      ? "将发送空动作配置，清除键盘侧的全部自定义宏与改键。确认继续？"
      : `将向键盘写入 ${n} 个动作（${cfg.summary.slots} 个宏/快捷槽 + ${cfg.summary.remaps} 个改键），共 ${cfg.summary.reports} 个报告。写入期间键盘按键可能暂时失效，请先保存工作。确认继续？`;
    if (!window.confirm(msg)) return;
    dom.p2WriteMacros.disabled = true;
    try {
      for (let i = 0; i < cfg.packets.length; i += 1) {
        macroStatus(`正在发送配置报告 ${i + 1}/${cfg.packets.length}…`, "busy");
        await sendNative(cfg.packets[i]);
        if (i === 17) await delay(50); // FUN_00411e30: Sleep(0x32) after macro stream commit
        else await delay(i >= 1 && i <= 16 ? 4 : 10);
      }
      macroStatus(`已发送全部 ${cfg.packets.length} 个报告。配置写入为实验性功能，实际触发效果需以键盘硬件为准。`, "ok");
      APP.showToast("宏 / 改键配置已发送", `${cfg.summary.total} 个动作，${cfg.packets.length} 个报告。`, "success");
    } catch (err) {
      macroStatus(`写入失败：${err && err.message ? err.message : err}`, "error");
      APP.showToast("配置写入失败", String(err && err.message ? err.message : err), "error");
    } finally { refreshConnection(); }
  }

  /* ---------------- local JSON backup (no HID traffic) ---------------- */
  function setBackupStatus(text, kind) {
    dom.p2BackupStatus.textContent = text;
    dom.p2BackupStatus.dataset.state = kind || "";
  }

  function buildBackup() {
    const actions = P2.normalizeActionList(state.actions.actions);
    const steps = P2.normalizeStepsDraft(state.actions.steps);
    const light = APP.exportStore();
    return {
      format: "lt104-web-driver-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      device: { vendorId: 0x1a2c, productId: 0x8280, product: "LT104" },
      data: { light, phase2: { actions, steps } },
    };
  }

  // Validate every section before touching localStorage/UI, then apply. A bad
  // file leaves both the main presets and the phase-two lists untouched.
  function importBackupText(text) {
    let obj;
    try { obj = JSON.parse(text); }
    catch (_) { throw new SyntaxError("备份文件不是有效的 JSON"); }
    if (!obj || typeof obj !== "object" || Array.isArray(obj) || obj.format !== "lt104-web-driver-backup" || obj.version !== 1) {
      throw new RangeError("不是受支持的 LT104 网页驱动备份（需要 format=lt104-web-driver-backup、version=1）");
    }
    const dev = obj.device;
    if (dev && (dev.vendorId !== 0x1a2c || dev.productId !== 0x8280)) throw new RangeError("备份来自其他设备，与 LT104 (1A2C:8280) 不匹配");
    if (!obj.data || typeof obj.data !== "object" || !obj.data.phase2 || typeof obj.data.phase2 !== "object") throw new TypeError("备份缺少 data.phase2");
    const p2 = obj.data.phase2;
    const actions = P2.normalizeActionList(p2.actions);
    const steps = P2.normalizeStepsDraft(p2.steps);
    const light = APP.importStore(obj.data.light);
    state.actions.actions = actions;
    state.actions.steps = steps;
    saveActions();
    renderSteps();
    renderActions();
    macroStatus("已导入本地备份，动作列表已恢复（尚未写入键盘）。", "ok");
    return { actions: actions.length, lightProfiles: light.profiles.length };
  }

  function exportBackup() {
    try {
      const backup = buildBackup();
      const text = JSON.stringify(backup, null, 2) + "\n";
      const blob = new Blob([text], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      link.href = url;
      link.download = `lt104-backup-${stamp}.json`;
      link.hidden = true;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      const summary = `已导出：${backup.data.phase2.actions.length} 个动作 / ${backup.data.light.profiles.length} 套灯效。`;
      setBackupStatus(summary, "ok");
      APP.showToast("本地备份已导出", "文件只包含浏览器里的灯效方案和动作列表；没有读取键盘配置。", "success");
    } catch (err) {
      const msg = String(err && err.message ? err.message : err);
      setBackupStatus(`导出失败：${msg}`, "error");
      APP.showToast("备份导出失败", msg, "error");
    }
  }

  async function importBackupFile(file) {
    if (file.size > 1024 * 1024) throw new RangeError("备份文件超过 1 MB 上限");
    return importBackupText(await file.text());
  }

  function bindBackup() {
    dom.p2ExportBackup.addEventListener("click", exportBackup);
    dom.p2ImportBackup.addEventListener("click", () => {
      dom.p2ImportFile.value = "";
      dom.p2ImportFile.click();
    });
    dom.p2ImportFile.addEventListener("change", async () => {
      const file = dom.p2ImportFile.files && dom.p2ImportFile.files[0];
      if (!file) return;
      try {
        const result = await importBackupFile(file);
        const summary = `已导入本地备份：${result.actions} 个动作 / ${result.lightProfiles} 套灯效；尚未写入键盘。`;
        setBackupStatus(summary, "ok");
        APP.showToast("本地备份已导入", "只更新浏览器本机预设；要写入键盘，请回到各面板手动同步。", "success");
      } catch (err) {
        const msg = String(err && err.message ? err.message : err);
        setBackupStatus(`导入失败，原配置未改动：${msg}`, "error");
        APP.showToast("备份导入失败", msg, "error");
      } finally {
        dom.p2ImportFile.value = "";
      }
    });
  }

  function bindTabs() {
    $$(".p2-tab").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.p2Tab));
      btn.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const tabs = $$(".p2-tab");
        let i = tabs.indexOf(btn);
        if (event.key === "ArrowRight") i = (i + 1) % tabs.length;
        if (event.key === "ArrowLeft") i = (i - 1 + tabs.length) % tabs.length;
        if (event.key === "Home") i = 0;
        if (event.key === "End") i = tabs.length - 1;
        setTab(tabs[i].dataset.p2Tab);
        tabs[i].focus();
      });
    });
    setTab("audio", false);
  }

  function init() {
    cache();
    bindTabs();
    setupAudioControls();
    setupMacroControls();
    bindBackup();
    window.addEventListener("lt104:connection", refreshConnection);
    refreshConnection();
    dom.p2AudioStop.disabled = true;
  }

  window.lt104Phase2App = { state, P2, buildBackup, importBackupText };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
