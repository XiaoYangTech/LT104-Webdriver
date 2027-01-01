/* LT104 Light Studio — UI, local presets, WebHID transport and lighting preview. */
(function () {
  "use strict";

  const P = window.LT104Protocol;
  const LAYOUT = window.LT104_LAYOUT || [];
  const STORAGE_KEY = "lt104.light-studio.v1";
  const DEFAULT_DRAFT = Object.freeze({ mode: 5, brightness: 6, speed: 4, direction: 0, colorIndex: 0, colorSelector: 0 });
  const PROFILE_NAMES = Object.freeze(["方案 1", "方案 2", "方案 3"]);
  const KEY_LABELS = Object.freeze({
    Backspace: "Back", PrintScreen: "PrtSc", ScrollLock: "ScrLk", CapsLock: "Caps",
    Insert: "Ins", Delete: "Del", Del: "Del", NumLock: "Num", Pause: "Pause",
  });

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => Array.from(document.querySelectorAll(selector));
  const pad2 = (value) => String(value).padStart(2, "0");
  const clone = (value) => Object.assign({}, value);
  const sameSettings = (a, b) => !!a && !!b && Object.keys(DEFAULT_DRAFT).every((key) => a[key] === b[key]);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
  const pad = (hex) => hex.replace("#", "").match(/.{2}/g).map((part) => parseInt(part, 16));
  const mix = (a, b, amount) => {
    const f = clamp(amount, 0, 1);
    return a.map((channel, index) => Math.round(channel + (b[index] - channel) * f));
  };
  const rgbaVar = (rgb) => rgb.join(", ");

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s /= 100; l /= 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs((h / 60) % 2 - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [r, g, b].map((v) => Math.round((v + m) * 255));
  }

  // Mode 21 (audio rhythm) lives in the dedicated Music view; the light-mode
  // list exposes the other 19 firmware lighting modes.
  const LIGHT_MODES = Object.freeze(P.MODES.filter((mode) => mode.id !== 21));
  const modesById = new Map(LIGHT_MODES.map((mode) => [mode.id, mode]));
  P.MODES.forEach((mode) => {
    mode.rgb = mode.palette.map(pad);
  });

  function validateStoredSettings(value) {
    if (!value || typeof value !== "object") return null;
    try {
      const result = {
        mode: Number(value.mode), brightness: Number(value.brightness), speed: Number(value.speed),
        direction: Number(value.direction || 0), colorIndex: Number(value.colorIndex || 0), colorSelector: Number(value.colorSelector || 0),
      };
      P.buildLightPacket(result);
      if (!modesById.has(result.mode) || result.brightness < 1 || result.brightness > 6 || result.speed < 1 || result.speed > 5) return null;
      return result;
    } catch (_) { return null; }
  }

  function loadStore() {
    const fallback = { version: 1, active: 0, profiles: PROFILE_NAMES.map((name) => ({ name, settings: clone(DEFAULT_DRAFT) })) };
    try {
      const raw = JSON.parse(localStorage.getItem(STORAGE_KEY));
      if (!raw || raw.version !== 1 || !Array.isArray(raw.profiles)) return fallback;
      const profiles = fallback.profiles.map((item, index) => {
        const stored = raw.profiles[index];
        const settings = validateStoredSettings(stored && stored.settings);
        const name = stored && typeof stored.name === "string" && stored.name.trim() ? stored.name.trim().slice(0, 16) : item.name;
        return { name, settings: settings || clone(DEFAULT_DRAFT) };
      });
      return { version: 1, active: clamp(Number.isInteger(raw.active) ? raw.active : 0, 0, 2), profiles };
    } catch (_) { return fallback; }
  }

  function saveStore() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state.store)); }
    catch (_) { /* Private mode or disabled storage: keep presets in memory. */ }
  }

  function exportStore() {
    return {
      version: 1,
      active: state.store.active,
      profiles: state.store.profiles.map((profile) => ({ name: profile.name, settings: clone(profile.settings) })),
    };
  }

  // Strict local import used by the phase-two backup reader. Validation runs
  // before mutating state, so a bad backup leaves all three profiles intact.
  function importStore(raw) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || raw.version !== 1 || !Array.isArray(raw.profiles) || raw.profiles.length !== 3) {
      throw new RangeError("灯效备份必须包含 version 1 与 3 套方案");
    }
    if (!Number.isInteger(raw.active) || raw.active < 0 || raw.active > 2) throw new RangeError("灯效备份 active 必须是 0..2 的整数");
    const profiles = raw.profiles.map((stored, index) => {
      const settings = validateStoredSettings(stored && stored.settings);
      if (!settings) throw new RangeError(`灯效方案 ${index + 1} 的参数无效`);
      const name = stored && typeof stored.name === "string" && stored.name.trim() ? stored.name.trim().slice(0, 16) : PROFILE_NAMES[index];
      return { name, settings };
    });
    state.store = { version: 1, active: raw.active, profiles };
    state.profileIndex = raw.active;
    state.draft = clone(profiles[raw.active].settings);
    saveStore();
    syncUI(true);
    return exportStore();
  }

  const state = {
    store: loadStore(),
    profileIndex: 0,
    draft: clone(DEFAULT_DRAFT),
    applied: null,
    device: null,
    connected: false,
    collection: null,
    sending: false,
    lastSend: null,
    connecting: false,
    hoverKey: null,
  };
  state.profileIndex = state.store.active;
  state.draft = clone(state.store.profiles[state.profileIndex].settings);

  const dom = {};
  const keyViews = [];
  let animationFrame = 0;
  let lastFrameAt = 0;
  let reducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (window.matchMedia) {
    const query = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onChange = (event) => { reducedMotion = event.matches; if (reducedMotion) renderPreviewFrame(1.2); };
    if (query.addEventListener) query.addEventListener("change", onChange);
  }

  function cacheDom() {
    [
      "profileTabs", "connectionState", "connectionLabel", "connectBtn", "connectBtnLabel", "stageModeName", "stageModeEn",
      "draftBadge", "keyboard", "paletteDots", "modeList", "modeEmblem", "activeModeName", "activeModeEn", "activeModeNote",
      "modeIdText", "brightness", "brightnessValue", "speed", "speedValue", "resetBtn", "saveBtn", "applyBtn", "syncLine",
      "packetHex", "transportTag", "factName", "factIds", "factCollection", "factLastSend", "statusNote", "toastRegion",
    ].forEach((id) => { dom[id] = document.getElementById(id); });
  }

  function showToast(title, detail, kind) {
    const toast = document.createElement("div");
    toast.className = "toast";
    toast.dataset.kind = kind || "info";
    const icon = document.createElement("span");
    icon.className = "toast-icon";
    icon.textContent = kind === "success" ? "✓" : kind === "error" ? "!" : kind === "warn" ? "△" : "i";
    const body = document.createElement("div");
    const strong = document.createElement("strong");
    strong.textContent = title;
    const text = document.createElement("div");
    text.textContent = detail || "";
    body.append(strong);
    if (detail) body.append(text);
    toast.append(icon, body);
    dom.toastRegion.append(toast);
    const remove = () => {
      if (toast.classList.contains("is-leaving")) return;
      toast.classList.add("is-leaving");
      setTimeout(() => toast.remove(), 280);
    };
    setTimeout(remove, kind === "error" ? 6500 : 3800);
    toast.addEventListener("click", remove);
  }

  /* ---------- Layout & controls ---------- */
  function buildKeyboard() {
    const fragment = document.createDocumentFragment();
    LAYOUT.forEach((key, index) => {
      const node = document.createElement("div");
      node.className = "key" + (key.w >= 36 ? " key--wide" : "");
      node.style.left = `${(key.x / 600) * 100}%`;
      node.style.top = `${((key.y - 56) / 176) * 100}%`;
      node.style.width = `${(key.w / 600) * 100}%`;
      node.style.height = `${(key.h / 176) * 100}%`;
      node.dataset.index = String(index);
      node.dataset.key = key.name;
      node.dataset.code = key.code;
      const cap = document.createElement("span");
      cap.className = "cap";
      cap.textContent = KEY_LABELS[key.name] || key.name;
      node.append(cap);
      node.addEventListener("pointerenter", () => {
        state.hoverKey = index;
        if (reducedMotion) renderPreviewFrame(1.2);
      });
      node.addEventListener("pointerleave", () => {
        if (state.hoverKey === index) state.hoverKey = null;
        if (reducedMotion) renderPreviewFrame(1.2);
      });
      node.addEventListener("pointerdown", () => {
        node.classList.remove("is-pulse");
        void node.offsetWidth;
        node.classList.add("is-pulse");
        setTimeout(() => node.classList.remove("is-pulse"), 600);
        state.hoverKey = index;
        if (reducedMotion) renderPreviewFrame(1.2);
      });
      const cx = key.x + key.w / 2 - 300;
      const cy = key.y + key.h / 2 - 144;
      const view = {
        node, x: key.x, y: key.y, w: key.w, h: key.h, cx, cy,
        r: Math.sqrt(cx * cx + cy * cy) / 305,
        angle: Math.atan2(cy, cx),
        nx: key.x / 600, ny: (key.y - 64) / 160,
        phase: ((index * 73.137 + key.lightIndex * 17.17) % 1) * Math.PI * 2,
        randA: ((index * 0.61803398875) % 1), randB: ((index * 0.373 + 0.19) % 1),
      };
      keyViews.push(view);
      fragment.append(node);
    });
    dom.keyboard.append(fragment);
  }

  function buildModeButtons() {
    const fragment = document.createDocumentFragment();
    LIGHT_MODES.forEach((mode, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "mode-btn";
      button.id = `mode-option-${mode.id}`;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      button.dataset.mode = String(mode.id);
      button.style.setProperty("--c1", rgbaVar(mode.rgb[0]));
      button.style.setProperty("--c2", rgbaVar(mode.rgb[1] || mode.rgb[0]));
      const num = document.createElement("span"); num.className = "mode-num"; num.textContent = pad2(index + 1);
      const dot = document.createElement("span"); dot.className = "mode-dot";
      const name = document.createElement("span"); name.className = "mode-name"; name.textContent = mode.name;
      const arrow = document.createElement("span"); arrow.className = "mode-arrow"; arrow.textContent = "→"; arrow.setAttribute("aria-hidden", "true");
      button.append(num, dot, name, arrow);
      button.addEventListener("click", () => selectMode(mode.id));
      fragment.append(button);
    });
    dom.modeList.append(fragment);
  }

  function buildProfileTabs() {
    const fragment = document.createDocumentFragment();
    state.store.profiles.forEach((profile, index) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "profile-tab";
      button.setAttribute("role", "tab");
      button.dataset.index = String(index);
      button.textContent = profile.name;
      button.addEventListener("click", () => selectProfile(index));
      fragment.append(button);
    });
    dom.profileTabs.append(fragment);
  }

  function selectProfile(index) {
    if (index === state.profileIndex || !state.store.profiles[index]) return;
    state.profileIndex = index;
    state.store.active = index;
    state.draft = clone(state.store.profiles[index].settings);
    saveStore();
    syncUI(true);
    showToast(`已切换到${state.store.profiles[index].name}`, "这是浏览器本地保存的预设；点击“同步到键盘”才会写入。", "info");
  }

  function selectMode(modeId) {
    if (!modesById.has(modeId)) return;
    state.draft.mode = modeId;
    syncUI(true);
  }

  function updateNumberInput(property, rawValue) {
    const limits = property === "brightness" ? P.LIMITS.brightness : P.LIMITS.speed;
    const value = clamp(Math.round(Number(rawValue)), limits.min, limits.max);
    state.draft[property] = value;
    syncUI(true);
  }

  function adjustSlider(property, delta) {
    updateNumberInput(property, state.draft[property] + delta);
  }

  function setRangeVisual(input, output, value, limits) {
    input.value = String(value);
    const fill = ((value - limits.min) / (limits.max - limits.min)) * 100;
    input.style.setProperty("--fill", `${fill}%`);
    output.textContent = pad2(value);
  }

  function isDraftProfileDirty() {
    return !sameSettings(state.draft, state.store.profiles[state.profileIndex].settings);
  }

  function isDraftSynced() {
    return state.connected && sameSettings(state.draft, state.applied);
  }

  function syncUI(previewChanged) {
    const draft = state.draft;
    const mode = modesById.get(draft.mode);
    const c1 = mode.rgb[0], c2 = mode.rgb[1] || c1;
    $$(".mode-btn").forEach((button) => {
      const selected = Number(button.dataset.mode) === mode.id;
      button.setAttribute("aria-selected", String(selected));
      button.tabIndex = selected ? 0 : -1;
    });
    $$(".profile-tab").forEach((button, index) => {
      const active = index === state.profileIndex;
      button.setAttribute("aria-selected", String(active));
      button.dataset.modified = String(index === state.profileIndex ? isDraftProfileDirty() : false);
      button.textContent = state.store.profiles[index].name;
    });

    dom.stageModeName.textContent = mode.name;
    dom.stageModeEn.textContent = mode.en.toUpperCase();
    dom.activeModeName.textContent = mode.name;
    dom.activeModeEn.textContent = mode.en.toUpperCase();
    dom.activeModeNote.textContent = mode.note;
    dom.modeIdText.textContent = pad2(mode.id);
    document.documentElement.style.setProperty("--accent-rgb", rgbaVar(c1));
    dom.modeEmblem.style.setProperty("--c1", rgbaVar(c1));
    dom.modeEmblem.style.setProperty("--c2", rgbaVar(c2));
    dom.paletteDots.replaceChildren(...mode.rgb.map((rgb) => {
      const i = document.createElement("i");
      i.style.background = `rgb(${rgbaVar(rgb)})`;
      i.style.color = `rgb(${rgbaVar(rgb)})`;
      return i;
    }));
    setRangeVisual(dom.brightness, dom.brightnessValue, draft.brightness, P.LIMITS.brightness);
    setRangeVisual(dom.speed, dom.speedValue, draft.speed, P.LIMITS.speed);

    const packet = P.buildLightPacket(draft);
    dom.packetHex.textContent = P.toHex(packet, true);

    const synced = isDraftSynced();
    dom.draftBadge.textContent = synced ? "已同步" : state.applied ? "有改动" : "未同步";
    dom.draftBadge.dataset.state = synced ? "synced" : "draft";
    if (synced) {
      dom.syncLine.dataset.state = "ok";
      dom.syncLine.lastElementChild.textContent = mode.id === 21
        ? "模式入口已写入；要驱动实时幅度，请在“进阶实验台 → 音乐律动”启动音频采集。"
        : "浏览器已完成当前参数的 HID 写入调用；该灯控命令族没有读取回执。";
    } else if (!state.connected) {
      dom.syncLine.dataset.state = "";
      dom.syncLine.lastElementChild.textContent = "先在浏览器里连接 LT104，再同步灯效。";
    } else if (state.applied) {
      dom.syncLine.dataset.state = "dirty";
      dom.syncLine.lastElementChild.textContent = "参数与键盘最近一次写入不同，点击“同步到键盘”生效。";
    } else {
      dom.syncLine.dataset.state = "";
      dom.syncLine.lastElementChild.textContent = "已连接。点击“同步到键盘”发送当前灯效报文。";
    }
    dom.applyBtn.disabled = state.sending;
    if (previewChanged) applyPreviewTheme(mode);
  }

  function applyPreviewTheme(mode) {
    const bezel = document.querySelector(".keyboard-bezel");
    if (!bezel) return;
    bezel.style.setProperty("--ambient", rgbaVar(mode.rgb[0]));
    bezel.style.setProperty("--ambient-2", rgbaVar(mode.rgb[1] || mode.rgb[0]));
    renderPreviewFrame(performance.now() / 1000);
  }

  /* ---------- Lighting preview: a deliberately illustrative front-end approximation ---------- */
  function renderPreviewFrame(time) {
    const mode = modesById.get(state.draft.mode);
    if (!mode) return;
    const speedFactor = 0.38 + state.draft.speed * 0.22;
    const brightFactor = 0.45 + state.draft.brightness * 0.092;
    const palette = mode.rgb;
    const first = palette[0], second = palette[1] || palette[0], third = palette[2] || second;
    let rgb, power;

    const originIndex = state.hoverKey !== null ? state.hoverKey : Math.floor(time * 0.72 * speedFactor) % Math.max(1, keyViews.length);
    const origin = keyViews[originIndex] || { cx: 0, cy: 0 };

    for (let i = 0; i < keyViews.length; i += 1) {
      const key = keyViews[i];
      const t = time;
      switch (mode.effect) {
        case "solid":
          rgb = mix(first, second, 0.15 + 0.25 * Math.sin(key.nx * 2.1 + key.ny * 1.7));
          power = 0.65;
          break;
        case "breathing": {
          const wave = 0.5 + 0.5 * Math.sin(t * 1.55 * speedFactor + key.nx * 0.7);
          power = 0.09 + 0.75 * wave * wave;
          rgb = mix(first, second, key.ny * 0.55 + 0.15);
          break;
        }
        case "windmill": {
          const blade = 0.5 + 0.5 * Math.sin(4 * key.angle + t * 1.55 * speedFactor + key.r * 1.5);
          power = 0.09 + 0.83 * Math.pow(blade, 2.2);
          rgb = mix(first, second, blade);
          break;
        }
        case "wave": {
          const v = Math.sin(key.x * 0.031 - t * 1.45 * speedFactor + Math.sin(key.y * 0.04) * 1.8);
          const crest = Math.pow(0.5 + 0.5 * v, 2.4);
          power = 0.09 + 0.84 * crest;
          rgb = mix(second, first, 0.35 + 0.65 * crest);
          break;
        }
        case "stream": {
          const s = key.x + key.y * 0.65;
          const band = Math.pow(0.5 + 0.5 * Math.sin(s * 0.061 - t * 2.0 * speedFactor), 4);
          power = 0.11 + 0.82 * band;
          rgb = mix(first, second, band);
          break;
        }
        case "iridescent": {
          const hue = 198 + key.nx * 185 + key.ny * 70 + t * 22 * speedFactor;
          rgb = hslToRgb(hue, 94, 65);
          power = 0.55 + 0.28 * Math.sin(t * 1.15 * speedFactor + key.x * 0.02);
          break;
        }
        case "ripples": {
          const ring = Math.pow(0.5 + 0.5 * Math.sin(key.r * 24 - t * 2.75 * speedFactor), 6);
          power = (0.075 + 0.88 * ring) * Math.max(0.42, 1 - key.r * 0.3);
          rgb = mix(first, second, key.r);
          break;
        }
        case "confetti": {
          const speed = 1.3 + key.randA * 2.4;
          const glint = Math.pow(Math.max(0, Math.sin(t * speed * speedFactor + key.phase)), 5);
          power = 0.09 + 0.88 * glint;
          rgb = palette[Math.floor(key.randB * palette.length) % palette.length];
          break;
        }
        case "trigger": {
          const cycle = (t * 0.52 * speedFactor) % 1.45;
          const ring = Math.exp(-Math.pow((key.r - cycle) / 0.105, 2));
          power = 0.075 + 0.9 * ring;
          rgb = mix(second, first, clamp(ring * 1.25, 0, 1));
          break;
        }
        case "trail": {
          const streak = Math.pow(Math.max(0, Math.sin(key.x * 0.024 - t * 1.65 * speedFactor + key.randA * 0.9)), 8);
          power = 0.105 + 0.82 * streak;
          rgb = mix(first, second, key.r);
          break;
        }
        case "keyripple": {
          const dx = key.cx - origin.cx, dy = key.cy - origin.cy;
          const distance = Math.sqrt(dx * dx + dy * dy) / 305;
          const ring = Math.pow(0.5 + 0.5 * Math.sin(distance * 25 - (t * 4.4 * speedFactor) % (Math.PI * 2) - 1.5), 4);
          power = (0.09 + 0.88 * ring) * Math.exp(-distance * 0.44);
          rgb = mix(first, second, distance * 0.85);
          if (i === originIndex) { power = 0.94; rgb = first; }
          break;
        }
        case "bloom": {
          const petals = Math.pow(0.5 + 0.5 * Math.cos(8 * key.angle + t * 0.58 * speedFactor), 3);
          const wave = Math.pow(0.5 + 0.5 * Math.sin(key.r * 19 - t * 1.6 * speedFactor), 3);
          const flower = (0.56 * petals * Math.max(0, 1 - key.r * 0.7) + 0.44 * wave);
          power = 0.085 + 0.85 * flower;
          rgb = mix(first, palette[2] || second, petals * 0.6 + key.r * 0.35);
          break;
        }
        case "marquee": {
          const cycle = 760;
          let head = (t * 155 * speedFactor) % cycle;
          let distance = Math.abs(key.x - head);
          distance = Math.min(distance, cycle - distance);
          const beam = Math.exp(-Math.pow(distance / 57, 2));
          power = 0.08 + 0.9 * beam;
          rgb = mix(second, first, beam);
          break;
        }
        case "storm": {
          const spin = Math.sin(3 * key.angle + key.r * 13 - t * 3.3 * speedFactor);
          power = 0.12 + 0.8 * Math.pow(0.5 + 0.5 * spin, 2);
          rgb = palette[Math.floor((key.angle / (Math.PI * 2) + 1 + t * 0.08) * palette.length * 3) % palette.length];
          break;
        }
        case "serpentine": {
          const row = Math.round((key.y - 76) / 26);
          const direction = row % 2 === 0 ? 1 : -1;
          const sweep = Math.pow(0.5 + 0.5 * Math.sin(key.nx * 19 * direction + row * 1.7 - t * 2.35 * speedFactor), 3);
          power = 0.08 + 0.87 * sweep;
          rgb = mix(first, second, sweep);
          break;
        }
        case "starlight": {
          const frequency = 0.9 + key.randA * 2.8;
          const twinkle = Math.pow(Math.max(0, Math.sin(t * frequency * speedFactor + key.phase)), 3);
          power = 0.1 + 0.86 * twinkle * (0.45 + key.randB * 0.55);
          rgb = mix(second, first, twinkle);
          break;
        }
        case "flow": {
          const travel = t * 150 * speedFactor;
          const span = 250;
          let d = (travel - (key.x + key.y * 0.46)) % span;
          if (d < 0) d += span;
          const tail = Math.exp(-d / 58);
          power = 0.075 + 0.9 * tail;
          rgb = mix(second, first, tail);
          break;
        }
        case "diagonal": {
          const band = Math.pow(0.5 + 0.5 * Math.sin((key.x + key.y * 0.85) * 0.054 - t * 2.25 * speedFactor), 3);
          power = 0.095 + 0.86 * band;
          rgb = mix(first, second, band);
          break;
        }
        case "sine": {
          const v = 0.5 + 0.5 * Math.sin(key.x * 0.025 + key.y * 0.046 - t * 2.15 * speedFactor);
          power = 0.12 + 0.82 * Math.pow(v, 1.5);
          rgb = v < 0.5 ? mix(first, second, v * 2) : mix(second, third, (v - 0.5) * 2);
          break;
        }
        case "audio":
        default: {
          const beat = Math.pow(1 - ((t * 2.0 * speedFactor) % 1), 4);
          const bars = 0.5 + 0.5 * Math.sin(key.x * 0.055 + t * 4.2 * speedFactor + Math.sin(key.y * 0.04));
          const energy = clamp(0.3 + 0.7 * beat + 0.25 * bars, 0, 1.35);
          power = clamp(0.1 + 0.68 * energy, 0, 0.95);
          rgb = mix(first, second, key.nx * 0.8 + 0.1 * bars);
          break;
        }
      }
      power = clamp(power * brightFactor, 0.035, 0.98);
      key.node.style.setProperty("--glow", rgbaVar(rgb));
      key.node.style.setProperty("--power", power.toFixed(3));
    }
  }

  function animationLoop(now) {
    if (now - lastFrameAt >= 32) {
      lastFrameAt = now;
      renderPreviewFrame(now / 1000);
    }
    animationFrame = requestAnimationFrame(animationLoop);
  }

  function startPreview() {
    cancelAnimationFrame(animationFrame);
    if (reducedMotion) { renderPreviewFrame(1.2); return; }
    animationFrame = requestAnimationFrame(animationLoop);
  }

  /* ---------- WebHID transport ---------- */
  function setConnectionState(kind, label) {
    dom.connectionState.dataset.state = kind;
    dom.connectionLabel.textContent = label;
  }

  function matchingCollection(device) {
    if (!device || !Array.isArray(device.collections)) return null;
    return device.collections.find((collection) => collection.usagePage === P.DEVICE.usagePage && collection.usage === P.DEVICE.usage) || null;
  }

  function updateConnectedUI() {
    const d = state.device;
    dom.connectBtn.dataset.connected = String(state.connected);
    dom.connectBtnLabel.textContent = state.connected ? "断开连接" : "连接键盘";
    dom.transportTag.textContent = state.connected ? "WebHID · OPEN" : "WebHID";
    if (state.connected && d) {
      setConnectionState("connected", "LT104 已连接");
      dom.factName.textContent = d.productName || "LT104";
      dom.factIds.textContent = `${d.vendorId.toString(16).padStart(4, "0").toUpperCase()} : ${d.productId.toString(16).padStart(4, "0").toUpperCase()}`;
      dom.factCollection.textContent = "0xFF01 / Usage 1 · RID 7";
      dom.statusNote.textContent = "已打开厂商集合：Report ID 7 + 7 字节 Feature 载荷。浏览器不会读取或记录你的打字内容。";
    } else {
      setConnectionState("disconnected", "键盘未连接");
      dom.factName.textContent = "尚未连接";
      dom.factIds.textContent = "1A2C : 8280";
      dom.factCollection.textContent = "0xFF01 / Usage 1";
      dom.statusNote.textContent = "所有操作都在本机浏览器内完成，预设保存在本机 localStorage。";
    }
    window.dispatchEvent(new CustomEvent("lt104:connection", { detail: { connected: state.connected } }));
  }

  function describeHidError(error) {
    const name = error && error.name ? error.name : "Error";
    if (name === "NotFoundError") return "没有选择设备。再次点击“连接键盘”，在浏览器弹窗里选中 LT104。";
    if (name === "SecurityError") return "浏览器拦截了设备选择。请确认页面来自 localhost 或 HTTPS，并由点击按钮触发连接。";
    if (name === "NotAllowedError") return "浏览器拒绝发送该 Feature 报文。请确认连接的是 LT104（1A2C:8280）且未被官方驱动占用。";
    return (error && error.message) || String(error);
  }

  async function connectKeyboard() {
    if (state.connecting || state.sending) return;
    if (!("hid" in navigator)) {
      setConnectionState("error", "当前浏览器不支持 WebHID");
      showToast("浏览器不支持 WebHID", "请改用桌面版 Edge 或 Chrome，并通过 localhost 或 HTTPS 打开本页面。", "error");
      return;
    }
    if (state.connected && state.device) {
      disconnectCurrent("已断开连接", "键盘保持最后一次写入的灯效。");
      return;
    }
    state.connecting = true;
    dom.connectBtn.setAttribute("aria-busy", "true");
    setConnectionState("busy", "等待选择设备…");
    try {
      let granted = await navigator.hid.getDevices();
      let device = granted.find((candidate) => candidate.vendorId === P.DEVICE.vendorId && candidate.productId === P.DEVICE.productId);
      if (!device) {
        const picked = await navigator.hid.requestDevice({ filters: [{ vendorId: P.DEVICE.vendorId, productId: P.DEVICE.productId }] });
        device = (picked || []).find((candidate) => candidate.vendorId === P.DEVICE.vendorId && candidate.productId === P.DEVICE.productId);
      }
      if (!device) {
        throw new DOMException("No matching device chosen", "NotFoundError");
      }
      if (!device.opened) await device.open();
      const collection = matchingCollection(device);
      if (!collection) {
        try { await device.close(); } catch (_) { /* ignore */ }
        throw new Error("设备已打开，但没有找到 0xFF01 / Usage 1 灯控集合。请确认连接的是 LT104（1A2C:8280），而不是其它键盘。");
      }
      state.device = device;
      state.collection = collection;
      state.connected = true;
      state.applied = null;
      navigator.hid.addEventListener("disconnect", onHidDisconnect);
      updateConnectedUI();
      syncUI(false);
      showToast("LT104 已连接", "已找到厂商灯控集合，正在等待你点击“同步到键盘”。", "success");
      try { dom.connectBtn.focus({ preventScroll: true }); } catch (_) { /* older browsers */ }
    } catch (error) {
      setConnectionState("error", error && error.name === "NotFoundError" ? "未选择设备" : "连接失败");
      state.connecting = false;
      showToast("连接没有完成", describeHidError(error), error && error.name === "NotFoundError" ? "warn" : "error");
    } finally {
      state.connecting = false;
      dom.connectBtn.removeAttribute("aria-busy");
      if (!state.connected) {
        // Keep the explicit error label; otherwise restore the idle state.
        if (!dom.connectionState.dataset.state || dom.connectionState.dataset.state === "busy") setConnectionState("disconnected", "键盘未连接");
      }
    }
  }

  function onHidDisconnect(event) {
    if (state.device && event.device === state.device) disconnectCurrent("键盘已断开", "重新插好后点击“连接键盘”即可继续。");
  }

  function disconnectCurrent(title, detail) {
    const device = state.device;
    state.device = null;
    state.collection = null;
    state.connected = false;
    state.applied = null;
    if (device && device.opened) device.close().catch(() => {});
    updateConnectedUI();
    syncUI(false);
    showToast(title, detail, "info");
  }

  async function sendPacket(packet) {
    if (!state.connected || !state.device || !state.device.opened) {
      throw new Error("键盘尚未连接。请先点击右上角“连接键盘”。");
    }
    const bytes = packet instanceof Uint8Array ? packet : new Uint8Array(packet);
    if (bytes.length !== P.DEVICE.packetLength) throw new Error("灯光报文必须正好 64 字节。");
    const report = P.toWebHidReport(bytes);
    await state.device.sendFeatureReport(report.reportId, report.data);
  }

  async function applyDraft() {
    if (state.sending) return false;
    if (!state.connected) {
      showToast("还没有连接键盘", "点击右上角“连接键盘”，在浏览器弹窗里选择 LT104（1A2C:8280）。", "warn");
      dom.connectBtn.focus();
      return false;
    }
    let packet;
    try { packet = P.buildLightPacket(state.draft); }
    catch (error) { showToast("参数不合法", error.message, "error"); return false; }
    const sentDraft = clone(state.draft);
    const mode = modesById.get(sentDraft.mode);
    state.sending = true;
    dom.applyBtn.classList.add("is-sending");
    dom.applyBtn.classList.remove("is-sent");
    dom.applyBtn.disabled = true;
    dom.applyBtn.querySelector(".btn-label").textContent = "正在写入…";
    dom.syncLine.dataset.state = "";
    dom.syncLine.lastElementChild.textContent = "正在向 LT104 发送 Feature 报文（Report ID 7）…";
    try {
      await sendPacket(packet);
      state.applied = sentDraft;
      state.lastSend = { at: new Date(), packet, modeName: mode.name, bytes: packet.length };
      const clock = state.lastSend.at.toLocaleTimeString("zh-CN", { hour12: false });
      dom.factLastSend.textContent = `${clock} · RID7+7B · 成功`;
      dom.applyBtn.classList.remove("is-sending");
      dom.applyBtn.classList.add("is-sent");
      dom.applyBtn.querySelector(".btn-label").textContent = "已写入键盘";
      showToast(`已写入：${mode.name}`, mode.id === 21
        ? "已下发音乐模式入口。网页不会采集系统音频，实时律动需额外幅度报文。"
        : `亮度 ${pad2(sentDraft.brightness)} · 速度 ${pad2(sentDraft.speed)} · Report ID 7 已接受 7 字节载荷。`, "success");
      return true;
    } catch (error) {
      dom.factLastSend.textContent = `失败 · ${error && error.name ? error.name : "Error"}`;
      showToast("写入失败", `${describeHidError(error)} 若错误码是 NotAllowedError，请关闭占用键盘的官方驱动后重新连接。`, "error");
      dom.syncLine.dataset.state = "error";
      dom.syncLine.lastElementChild.textContent = "浏览器没有完成写入，键盘状态未确认。";
      return false;
    } finally {
      state.sending = false;
      dom.applyBtn.disabled = false;
      dom.applyBtn.classList.remove("is-sending");
      dom.applyBtn.querySelector(".btn-label").textContent = "同步到键盘";
      setTimeout(() => dom.applyBtn.classList.remove("is-sent"), 1300);
      syncUI(false);
    }
  }

  function saveCurrentProfile() {
    const profile = state.store.profiles[state.profileIndex];
    profile.settings = clone(state.draft);
    saveStore();
    syncUI(false);
    showToast(`已保存到${profile.name}`, "下次打开本页面会自动恢复这组灯效参数。", "success");
  }

  function resetCurrentDraft() {
    state.draft = clone(state.store.profiles[state.profileIndex].settings);
    syncUI(true);
    showToast("已恢复当前方案", "输入已回到该本地预设保存的值；键盘端未收到新报文。", "info");
  }

  function bindEvents() {
    // Reveal the skip link only for keyboard navigation; native HID choosers can
    // otherwise restore focus to the first focusable element after a mouse click.
    document.addEventListener("keydown", (event) => {
      if (event.key === "Tab") document.documentElement.classList.add("keyboard-nav");
    }, true);
    document.addEventListener("pointerdown", () => document.documentElement.classList.remove("keyboard-nav"), true);
    dom.connectBtn.addEventListener("click", connectKeyboard);
    dom.applyBtn.addEventListener("click", applyDraft);
    dom.saveBtn.addEventListener("click", saveCurrentProfile);
    dom.resetBtn.addEventListener("click", resetCurrentDraft);
    dom.brightness.addEventListener("input", (event) => updateNumberInput("brightness", event.target.value));
    dom.speed.addEventListener("input", (event) => updateNumberInput("speed", event.target.value));
    $$(".step-btn").forEach((button) => button.addEventListener("click", () => adjustSlider(button.dataset.step, Number(button.dataset.delta))));
    dom.modeList.addEventListener("keydown", (event) => {
      if (!["ArrowRight", "ArrowLeft", "ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
      event.preventDefault();
      const current = LIGHT_MODES.findIndex((mode) => mode.id === state.draft.mode);
      let next = current;
      if (event.key === "ArrowRight" || event.key === "ArrowDown") next = (current + 1) % LIGHT_MODES.length;
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") next = (current - 1 + LIGHT_MODES.length) % LIGHT_MODES.length;
      if (event.key === "Home") next = 0;
      if (event.key === "End") next = LIGHT_MODES.length - 1;
      selectMode(LIGHT_MODES[next].id);
      document.getElementById(`mode-option-${LIGHT_MODES[next].id}`).focus();
    });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) cancelAnimationFrame(animationFrame);
      else startPreview();
    });
  }

  async function init() {
    cacheDom();
    buildKeyboard();
    buildModeButtons();
    buildProfileTabs();
    bindEvents();
    updateConnectedUI();
    syncUI(true);
    startPreview();
    // Re-open a previously granted device without prompting when the browser exposes it.
    if ("hid" in navigator) {
      try {
        const granted = await navigator.hid.getDevices();
        const known = granted.find((device) => device.vendorId === P.DEVICE.vendorId && device.productId === P.DEVICE.productId && matchingCollection(device));
        if (known) {
          if (!known.opened) await known.open();
          state.device = known;
          state.collection = matchingCollection(known);
          state.connected = true;
          navigator.hid.addEventListener("disconnect", onHidDisconnect);
          updateConnectedUI();
          syncUI(false);
        }
      } catch (_) { /* A fresh user gesture is the normal path. */ }
    } else {
      dom.connectBtn.addEventListener("click", connectKeyboard, { once: false });
    }
  }

  window.lt104App = { state, sendPacket, applyDraft, selectMode, selectProfile, renderPreviewFrame, showToast, exportStore, importStore };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
