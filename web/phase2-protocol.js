/*
 * LT104 phase-two protocol builders.
 *
 * Sources (DeviceDriver.exe Beta 1.0.3.1):
 *   0x41a690 / 0x41a6e0                         : audio amplitude frames
 *   0x41ca90 / 0x41c590 / 0x41c710 / 0x41cf90 : macro/keymap stream
 *   0x411e30                                    : 0x99 remap block + framing
 *
 * Native packets are 64 bytes including Report ID 0x07 at index 0.
 * WebHID payload = native.slice(1, 8) (7 bytes), see protocol.js.
 */
(function (root, factory) {
  const base = (typeof module === "object" && module.exports) ? require("./protocol.js") : root.LT104Protocol;
  const api = factory(base);
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LT104Phase2 = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function (P) {
  "use strict";

  const PACKET = 64;
  const MAX_ACTIONS = 12;
  const MAX_MACRO_EVENTS = 30;

  function byte(value, name) {
    if (!Number.isInteger(value) || value < 0 || value > 255) throw new RangeError(`${name || "value"} must be an integer 0..255`);
    return value;
  }

  function packet(prefix, fields) {
    const data = new Uint8Array(PACKET);
    data.set(prefix, 0);
    if (fields) data.set(fields, prefix.length);
    return data;
  }

  function payload(native) {
    if (!(native instanceof Uint8Array) || native.length !== PACKET) throw new TypeError("expected 64-byte native packet");
    return P.toWebHidReport(native);
  }

  function hex(packet, count) {
    return Array.from(packet.slice(0, count || 8), (b) => b.toString(16).padStart(2, "0")).join(" ");
  }

  /* ---------------- realtime audio amplitude (0x89 family) ---------------- */
  function audioPacket(audioMode, level) {
    byte(audioMode, "audioMode");
    byte(level, "level");
    if (audioMode !== 1 && audioMode !== 2) throw new RangeError("audioMode must be 1 or 2");
    return packet([0x07, 0x23, 0x45, 0x67, 0x89], [audioMode, level, 0x00]);
  }

  // Mirrors FUN_0041a690 -> FUN_0041a6e0:
  //   abs(sample16) >> 8, multiplied by float gain, truncated, capped at 255.
  function audioLevel(peakAbs16, gain) {
    if (!Number.isFinite(peakAbs16) || !Number.isFinite(gain)) throw new RangeError("peak and gain must be finite");
    const sample = Math.max(0, Math.min(32768, Math.floor(peakAbs16)));
    const g = Math.max(0, Math.min(8, gain));
    return Math.max(0, Math.min(255, Math.trunc(Math.floor(sample / 256) * g)));
  }

  /* ---------------- macro delay quantizer: FUN_0041cf90 ---------------- */
  function encodeDelay(flag, ms) {
    if (flag !== 0 && flag !== 1) throw new RangeError("flag must be 0 (press) or 1 (release)");
    if (!Number.isFinite(ms)) throw new RangeError("delay must be finite");
    let d = Math.max(0, Math.min(31000, Math.trunc(ms)));
    let magnitude;
    if (d < 11) magnitude = 1;
    else if (d < 311) magnitude = Math.floor(d / 10);
    else if (d < 1551) magnitude = 32 + Math.floor(d / 50);
    else if (d <= 3100) magnitude = 32 + Math.floor(d / 100);
    else magnitude = 96 + Math.floor(d / 1000);
    const result = (flag << 7) | (magnitude & 0x7f);
    return result < 2 ? 1 : result;
  }

  /* ---------------- macro slot builders ---------------- */
  function encodeMacroSlot(keyCode, repeat, events) {
    byte(keyCode, "keyCode");
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > 255) throw new RangeError("repeat must be 1..255");
    if (!Array.isArray(events) || events.length === 0 || events.length > MAX_MACRO_EVENTS) throw new RangeError(`macro must have 1..${MAX_MACRO_EVENTS} events`);
    const slot = new Uint8Array(PACKET);
    slot[2] = keyCode;
    slot[3] = repeat;
    events.forEach((event, index) => {
      byte(event.usage, "event usage");
      byte(event.delay, "event delay");
      byte(event.flag, "event flag");
      slot[4 + index * 2] = event.usage;
      slot[5 + index * 2] = encodeDelay(event.flag, event.delay);
    });
    return slot;
  }

  /**
   * Strict backup/import validator for macro UI actions. Only wire-relevant
   * fields survive; macro events are recomputed from steps so an imported
   * JSON file cannot smuggle inconsistent event bytes or oversized strings.
   */
  function normalizeActionList(input) {
    if (!Array.isArray(input) || input.length > MAX_ACTIONS) throw new RangeError(`at most ${MAX_ACTIONS} actions per keyboard profile`);
    const actions = [];
    const seen = new Set();
    for (const item of input) {
      if (!item || typeof item !== "object" || Array.isArray(item)) throw new TypeError("action must be an object");
      const keyCode = byte(item.keyCode, "action keyCode");
      if (seen.has(keyCode)) throw new RangeError(`duplicate trigger key 0x${keyCode.toString(16)}`);
      seen.add(keyCode);
      if (item.kind === "macro") {
        if (!Number.isInteger(item.repeat) || item.repeat < 1 || item.repeat > 255) throw new RangeError("macro repeat must be an integer 1..255");
        if (!Array.isArray(item.steps) || item.steps.length === 0 || item.steps.length > MAX_MACRO_EVENTS / 2) throw new RangeError("macro needs 1..15 key steps");
        const steps = item.steps.map((step, index) => {
          if (!step || typeof step !== "object") throw new TypeError(`macro step ${index + 1} must be an object`);
          const usage = byte(step.usage, "step usage");
          if (usage === 0 || usage === 255) throw new RangeError("step usage must be 1..254");
          const holdMs = Number(step.holdMs);
          const gapMs = Number(step.gapMs);
          if (!Number.isInteger(holdMs) || holdMs < 0 || holdMs > 31000 || !Number.isInteger(gapMs) || gapMs < 0 || gapMs > 31000) {
            throw new RangeError("step delays must be integers 0..31000 ms");
          }
          return { usage, holdMs, gapMs };
        });
        const events = macroEventsFromSteps(steps);
        encodeMacroSlot(keyCode, item.repeat, events);
        actions.push({ kind: "macro", keyCode, repeat: item.repeat, steps, events });
      } else if (item.kind === "builtin") {
        if (!Number.isInteger(item.builtinId) || !BUILTIN_EVENTS[item.builtinId]) throw new RangeError("builtinId must be an integer 1..15");
        encodeBuiltinSlot(keyCode, item.builtinId);
        actions.push({ kind: "builtin", keyCode, builtinId: item.builtinId });
      } else if (item.kind === "remap") {
        const targetUsage = byte(item.targetUsage, "targetUsage");
        if (targetUsage === keyCode) throw new RangeError("remap source and target must differ");
        actions.push({ kind: "remap", keyCode, targetUsage });
      } else {
        throw new RangeError(`unknown action kind: ${item.kind}`);
      }
    }
    buildConfigSequence(actions);
    return actions;
  }

  function normalizeStepsDraft(input) {
    if (input === undefined || input === null) return [];
    if (!Array.isArray(input) || input.length > MAX_MACRO_EVENTS / 2) throw new RangeError("at most 15 draft macro steps");
    return input.map((step, index) => {
      if (!step || typeof step !== "object") throw new TypeError(`macro step ${index + 1} must be an object`);
      const usage = byte(step.usage, "step usage");
      if (usage === 0 || usage === 255) throw new RangeError("step usage must be 1..254");
      const holdMs = Number(step.holdMs);
      const gapMs = Number(step.gapMs);
      if (!Number.isInteger(holdMs) || holdMs < 0 || holdMs > 31000 || !Number.isInteger(gapMs) || gapMs < 0 || gapMs > 31000) {
        throw new RangeError("step delays must be integers 0..31000 ms");
      }
      return { usage, holdMs, gapMs };
    });
  }

  // Build a normal key press macro from key steps. Each step is
  // {usage, holdMs, gapMs}: press with holdMs, release with gapMs.
  function macroEventsFromSteps(steps) {
    if (!Array.isArray(steps) || steps.length === 0) throw new RangeError("macro needs at least one key step");
    if (steps.length > MAX_MACRO_EVENTS / 2) throw new RangeError("each key step uses press+release, so at most 15 steps fit in 30 events");
    const events = [];
    for (const step of steps) {
      const usage = byte(step.usage, "step usage");
      const holdMs = Number(step.holdMs === undefined ? 30 : step.holdMs);
      const gapMs = Number(step.gapMs === undefined ? 20 : step.gapMs);
      if (!Number.isFinite(holdMs) || holdMs < 0 || holdMs > 31000 || !Number.isFinite(gapMs) || gapMs < 0 || gapMs > 31000) throw new RangeError("step delays must be 0..31000 ms");
      events.push({ usage, flag: 0, delay: Math.trunc(holdMs) });
      events.push({ usage, flag: 1, delay: Math.trunc(gapMs) });
    }
    return events;
  }

  const BUILTIN_NAMES = Object.freeze({
    1: "全选 (Ctrl+A)", 2: "复制 (Ctrl+C)", 3: "剪贴 (Ctrl+X)", 4: "粘贴 (Ctrl+V)",
    5: "撤销 (Ctrl+Z)", 6: "保存 (Ctrl+S)", 7: "我的电脑 (Win+E)", 8: "锁屏 (Win+L)",
    9: "显示桌面 (Win+D)", 10: "切换窗口 (Alt+Tab)", 11: "最小化所有窗口 (Win+M)",
    12: "关闭当前窗口 (Ctrl+W)", 13: "最大化 (Alt+Space,X)", 14: "最小化 (Alt+Space,N)",
    15: "关闭应用 (Alt+F4)",
  });

  // Exact pairs written by FUN_0041c710. flag 0 = first/down half, flag 1 = second/up half.
  // 13/14 intentionally reproduce the installed binary's duplicate 0x1B/0x11 pairs.
  const BUILTIN_EVENTS = Object.freeze({
    1: [[0xe0,0],[0x04,0],[0x04,1],[0xe0,1]],
    2: [[0xe0,0],[0x06,0],[0x06,1],[0xe0,1]],
    3: [[0xe0,0],[0x1b,0],[0x1b,1],[0xe0,1]],
    4: [[0xe0,0],[0x19,0],[0x19,1],[0xe0,1]],
    5: [[0xe0,0],[0x1d,0],[0x1d,1],[0xe0,1]],
    6: [[0xe0,0],[0x16,0],[0x16,1],[0xe0,1]],
    7: [[0xe3,0],[0x08,0],[0x08,1],[0xe3,1]],
    8: [[0xe3,0],[0x0f,0],[0x0f,1],[0xe3,1]],
    9: [[0xe3,0],[0x07,0],[0x07,1],[0xe3,1]],
    10: [[0xe2,0],[0x2b,0],[0x2b,1],[0xe2,1]],
    11: [[0xe3,0],[0x10,0],[0x10,1],[0xe3,1]],
    12: [[0xe0,0],[0x1a,0],[0x1a,1],[0xe0,1]],
    13: [[0xe2,0],[0x2c,0],[0x1b,1],[0x1b,1],[0x2c,1],[0xe2,1]],
    14: [[0xe2,0],[0x2c,0],[0x11,1],[0x11,1],[0x2c,1],[0xe2,1]],
    15: [[0xe2,0],[0x3d,0],[0x3d,1],[0xe2,1]],
  });

  function encodeBuiltinSlot(keyCode, builtinId) {
    byte(keyCode, "keyCode");
    if (!BUILTIN_EVENTS[builtinId]) throw new RangeError("builtinId must be 1..15");
    const slot = new Uint8Array(PACKET);
    slot[2] = keyCode;
    slot[3] = 1;
    BUILTIN_EVENTS[builtinId].forEach(([usage, flag], index) => {
      slot[4 + index * 2] = usage;
      slot[5 + index * 2] = encodeDelay(flag, 10);
    });
    return slot;
  }

  /* ---------------- stream assembly (FUN_0041ca90 / 0x411e30) ---------------- */
  function encodeEscaped(raw768, marker) {
    if (!(raw768 instanceof Uint8Array) || raw768.length !== 768) throw new TypeError("expected 768-byte action stream");
    const out = new Uint8Array(1024);
    for (let chunk = 0; chunk < 32; chunk += 1) {
      const src = chunk * 24;
      const dst = chunk * 32;
      for (let group = 0; group < 4; group += 1) {
        out[dst + group * 8] = 0x07;
        out[dst + group * 8 + 1] = marker;
        for (let k = 0; k < 6; k += 1) out[dst + group * 8 + 2 + k] = raw768[src + group * 6 + k];
      }
    }
    return out;
  }

  function encodePairBlock(remaps) {
    const keys = new Uint8Array(12);
    const values = new Uint8Array(12);
    remaps.forEach((item, index) => {
      byte(item.keyCode, "remap keyCode");
      byte(item.targetUsage, "remap targetUsage");
      keys[index] = item.keyCode;
      values[index] = item.targetUsage;
    });
    const source = new Uint8Array(48);
    source.set(keys, 0);
    source.set(values, 12);
    const out = new Uint8Array(64);
    for (let group = 0; group < 8; group += 1) {
      out[group * 8] = 0x07;
      out[group * 8 + 1] = 0x99;
      out.set(source.slice(group * 6, group * 6 + 6), group * 8 + 2);
    }
    return out;
  }

  /**
   * actions: [{kind:"macro", keyCode, repeat, events:[...]}, {kind:"builtin", keyCode, builtinId},
   *           {kind:"remap", keyCode, targetUsage}]
   * Returns { packets, actionReports, pairBlock, summary, preview }.
   * Official order: start, 16x 64B 0x88 stream, commit, sleep 50ms, 0x76..10, 0x99 block, 0xFE..00.
   */
  function buildConfigSequence(actions) {
    if (!Array.isArray(actions) || actions.length > MAX_ACTIONS) throw new RangeError(`at most ${MAX_ACTIONS} actions per keyboard profile`);
    const slots = [];
    const remaps = [];
    const seen = new Set();
    for (const action of actions) {
      if (!action || typeof action !== "object") throw new TypeError("invalid action");
      byte(action.keyCode, "action keyCode");
      if (seen.has(action.keyCode)) throw new RangeError(`duplicate trigger key 0x${action.keyCode.toString(16)}`);
      seen.add(action.keyCode);
      if (action.kind === "macro") {
        if (slots.length >= MAX_ACTIONS) throw new RangeError("macro/builtin slot limit reached");
        slots.push(encodeMacroSlot(action.keyCode, action.repeat, action.events));
      } else if (action.kind === "builtin") {
        if (slots.length >= MAX_ACTIONS) throw new RangeError("macro/builtin slot limit reached");
        slots.push(encodeBuiltinSlot(action.keyCode, action.builtinId));
      } else if (action.kind === "remap") {
        byte(action.targetUsage, "targetUsage");
        if (remaps.length >= MAX_ACTIONS) throw new RangeError("remap pair limit reached");
        remaps.push({ keyCode: action.keyCode, targetUsage: action.targetUsage });
      } else {
        throw new RangeError(`unknown action kind: ${action.kind}`);
      }
    }
    const raw = new Uint8Array(768);
    slots.forEach((slot, index) => raw.set(slot, index * 64));
    const escaped = encodeEscaped(raw, 0x88);
    const actionReports = [];
    for (let i = 0; i < 16; i += 1) actionReports.push(escaped.slice(i * 64, i * 64 + 64));
    const start = packet([0x07, 0x01, 0x23, 0x45, 0x67]);
    const commit = packet([0x07, 0xab, 0xcd, 0xef]);
    const syncStart = packet([0x07, 0x76, 0x54, 0x32, 0x10]);
    const pairBlock = encodePairBlock(remaps);
    const end = packet([0x07, 0xfe, 0xdc, 0xba, 0x00]);
    const packets = [start, ...actionReports, commit, syncStart, pairBlock, end];
    return {
      packets,
      actionReports,
      pairBlock,
      summary: { total: actions.length, slots: slots.length, remaps: remaps.length, reports: packets.length },
      preview: packets.slice(0, 3).map((p) => hex(p, 16)),
    };
  }

  return {
    PACKET, MAX_ACTIONS, MAX_MACRO_EVENTS, BUILTIN_NAMES, BUILTIN_EVENTS,
    packet, payload, hex,
    audioPacket, audioLevel,
    encodeDelay, encodeMacroSlot, macroEventsFromSteps, encodeBuiltinSlot,
    encodeEscaped, encodePairBlock, buildConfigSequence,
    normalizeActionList, normalizeStepsDraft,
  };
});
