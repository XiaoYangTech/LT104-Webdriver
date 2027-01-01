"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P2 = require("../web/phase2-protocol.js");

const prefix = (packet, n = 8) => Array.from(packet.slice(0, n), (b) => b.toString(16).padStart(2, "0")).join(" ");

test("audio amplitude frames and gain law match FUN_0041a690 / 0x41a6e0", () => {
  assert.equal(prefix(P2.audioPacket(1, 0)), "07 23 45 67 89 01 00 00");
  assert.equal(prefix(P2.audioPacket(2, 255)), "07 23 45 67 89 02 ff 00");
  assert.equal(P2.audioLevel(32767, 1), 127);
  assert.equal(P2.audioLevel(32768, 1), 128);
  assert.equal(P2.audioLevel(32768, 2), 255);
  assert.equal(P2.audioLevel(0, 4), 0);
  assert.equal(P2.audioLevel(256 * 20, 1.5), 30);
  assert.throws(() => P2.audioPacket(3, 0), RangeError);
  assert.throws(() => P2.audioLevel(NaN, 1), RangeError);
});

test("delay quantizer reproduces the branch boundaries of FUN_0041cf90", () => {
  const cases = [
    [0, 0, 1], [0, 10, 1], [1, 10, 129], [0, 11, 1], [0, 100, 10],
    [0, 310, 31], [0, 311, 38], [1, 311, 166], [0, 1550, 63],
    [0, 1551, 47], [0, 3100, 63], [0, 3101, 99], [1, 31000, 255],
  ];
  for (const [flag, ms, expected] of cases) assert.equal(P2.encodeDelay(flag, ms), expected, `${flag}/${ms}`);
  assert.equal(P2.encodeDelay(0, -5), 1);
});

test("macro slot is 64 bytes with repeat count and press/release delay bytes", () => {
  const events = P2.macroEventsFromSteps([{ usage: 0x04, holdMs: 30, gapMs: 20 }]);
  const slot = P2.encodeMacroSlot(0x29, 3, events);
  assert.equal(slot.length, 64);
  assert.deepEqual(Array.from(slot.slice(0, 8)), [0, 0, 0x29, 3, 0x04, 3, 0x04, 130]);
  assert.ok(slot.slice(8).every((b) => b === 0));
});

test("built-in slots match exact FUN_0041c710 event pairs", () => {
  const slot = P2.encodeBuiltinSlot(0x3a, 1);
  assert.deepEqual(Array.from(slot.slice(0, 12)), [0, 0, 0x3a, 1, 0xe0, 1, 0x04, 1, 0x04, 0x81, 0xe0, 0x81]);
  assert.deepEqual(P2.BUILTIN_EVENTS[15], [[0xe2, 0], [0x3d, 0], [0x3d, 1], [0xe2, 1]]);
  assert.equal(Object.keys(P2.BUILTIN_EVENTS).length, 15);
  assert.equal(P2.BUILTIN_NAMES[10], "切换窗口 (Alt+Tab)");
});

test("escaped stream inserts 07 88 every 8 bytes and turns 768 bytes into 16 reports", () => {
  const raw = new Uint8Array(768);
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % 251;
  const out = P2.encodeEscaped(raw, 0x88);
  assert.equal(out.length, 1024);
  for (let block = 0; block < 128; block += 1) {
    assert.equal(out[block * 8], 0x07);
    assert.equal(out[block * 8 + 1], 0x88);
    for (let k = 0; k < 6; k += 1) assert.equal(out[block * 8 + 2 + k], raw[block * 6 + k]);
  }
});

test("remap pair block separates 12 key bytes and 12 target bytes inside 07 99 frames", () => {
  const block = P2.encodePairBlock([{ keyCode: 0x29, targetUsage: 0x1e }, { keyCode: 0x14, targetUsage: 0x1a }]);
  assert.equal(block.length, 64);
  assert.deepEqual(Array.from(block.slice(0, 10)), [7, 0x99, 0x29, 0x14, 0, 0, 0, 0, 7, 0x99]);
  assert.deepEqual(Array.from(block.slice(16, 22)), [7, 0x99, 0x1e, 0x1a, 0, 0]);
  for (let group = 0; group < 8; group += 1) assert.equal(block[group * 8], 0x07);
  for (let i = 0; i < 64; i += 1) {
    const pos = i % 8;
    if (pos === 0) assert.equal(block[i], 0x07);
    else if (pos === 1) assert.equal(block[i], 0x99);
    else if (i >= 24) assert.equal(block[i], 0);
  }
});

test("full config sequence has exact framing and 21 reports", () => {
  const actions = [
    { kind: "macro", keyCode: 0x29, repeat: 3, events: P2.macroEventsFromSteps([{ usage: 0x04, holdMs: 30, gapMs: 20 }]) },
    { kind: "builtin", keyCode: 0x3a, builtinId: 1 },
    { kind: "remap", keyCode: 0x14, targetUsage: 0x1e },
  ];
  const cfg = P2.buildConfigSequence(actions);
  assert.equal(cfg.packets.length, 21);
  assert.equal(prefix(cfg.packets[0]), "07 01 23 45 67 00 00 00");
  assert.equal(prefix(cfg.packets[1]), "07 88 00 00 29 03 04 03");
  // First 64-byte report covers raw action-stream bytes 0..47 (slot 0 only);
  // slot 1 starts at raw byte 64 and therefore straddles reports 2 and 3.
  assert.equal(cfg.actionReports.length, 16);
  assert.ok(cfg.actionReports.every((r) => r.length === 64));
  assert.equal(prefix(cfg.packets[17]), "07 ab cd ef 00 00 00 00");
  assert.equal(prefix(cfg.packets[18]), "07 76 54 32 10 00 00 00");
  assert.equal(prefix(cfg.packets[19]), "07 99 14 00 00 00 00 00");
  assert.equal(prefix(cfg.packets[20]), "07 fe dc ba 00 00 00 00");
  assert.deepEqual(cfg.summary, { total: 3, slots: 2, remaps: 1, reports: 21 });
  assert.ok(cfg.packets.every((p) => p.length === 64));
});

test("empty config still sends the full clearing frame", () => {
  const cfg = P2.buildConfigSequence([]);
  assert.equal(cfg.packets.length, 21);
  for (let i = 0; i < 64; i += 1) {
    if (i % 8 === 0) assert.equal(cfg.packets[1][i], 0x07);
    else if (i % 8 === 1) assert.equal(cfg.packets[1][i], 0x88);
    else assert.equal(cfg.packets[1][i], 0);
  }
  assert.deepEqual(cfg.summary, { total: 0, slots: 0, remaps: 0, reports: 21 });
});

test("bad action lists are rejected before transport", () => {
  const base = { kind: "remap", keyCode: 0x29, targetUsage: 0x1e };
  assert.throws(() => P2.buildConfigSequence(Array.from({ length: 13 }, (_, i) => ({ ...base, keyCode: i + 1 }))), RangeError);
  assert.throws(() => P2.buildConfigSequence([base, { ...base, targetUsage: 0x1a }]), RangeError);
  assert.throws(() => P2.buildConfigSequence([{ kind: "macro", keyCode: 1, repeat: 1, events: [] }]), RangeError);
  assert.throws(() => P2.buildConfigSequence([{ kind: "builtin", keyCode: 1, builtinId: 16 }]), RangeError);
  assert.throws(() => P2.macroEventsFromSteps(Array.from({ length: 16 }, () => ({ usage: 4 }))), RangeError);
});

test("backup action normalizer keeps canonical wire fields and recomputes events", () => {
  const imported = [
    { kind: "macro", keyCode: 0x29, repeat: 3, steps: [{ usage: 0x04, holdMs: 30, gapMs: 20 }], events: [{ usage: 0xff, flag: 0, delay: 1 }], keyName: "<b>ignored</b>" },
    { kind: "builtin", keyCode: 0x3a, builtinId: 1, builtinName: "ignored" },
    { kind: "remap", keyCode: 0x14, targetUsage: 0x1e, targetName: "ignored" },
  ];
  const normalized = P2.normalizeActionList(imported);
  assert.equal(normalized.length, 3);
  assert.deepEqual(normalized[0], {
    kind: "macro", keyCode: 0x29, repeat: 3,
    steps: [{ usage: 0x04, holdMs: 30, gapMs: 20 }],
    events: [{ usage: 0x04, flag: 0, delay: 30 }, { usage: 0x04, flag: 1, delay: 20 }],
  });
  assert.deepEqual(normalized[1], { kind: "builtin", keyCode: 0x3a, builtinId: 1 });
  assert.deepEqual(normalized[2], { kind: "remap", keyCode: 0x14, targetUsage: 0x1e });
  assert.equal("keyName" in normalized[0], false);
  assert.deepEqual(P2.normalizeActionList(normalized), normalized);
});

test("backup normalizer rejects malformed macros and duplicate triggers", () => {
  const validMacro = { kind: "macro", keyCode: 0x29, repeat: 1, steps: [{ usage: 4, holdMs: 30, gapMs: 20 }] };
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: [] }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: Array.from({ length: 16 }, () => ({ usage: 4, holdMs: 1, gapMs: 1 })) }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: [{ usage: 4, holdMs: 31001, gapMs: 1 }] }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: [{ usage: 4, holdMs: 1.5, gapMs: 1 }] }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: [{ usage: 0, holdMs: 1, gapMs: 1 }] }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, steps: [{ usage: 255, holdMs: 1, gapMs: 1 }] }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ ...validMacro, repeat: 0 }]), RangeError);
  assert.throws(() => P2.normalizeActionList([validMacro, { kind: "builtin", keyCode: 0x29, builtinId: 1 }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ kind: "remap", keyCode: 0x29, targetUsage: 0x29 }]), RangeError);
  assert.throws(() => P2.normalizeActionList([{ kind: "macro", keyCode: 0x29, repeat: 1, steps: [{ usage: 4, holdMs: 1, gapMs: 1 }] }, ...Array.from({ length: 12 }, (_, i) => ({ kind: "remap", keyCode: i + 1, targetUsage: 0x1e }))]), RangeError);
});

test("backup normalizer sanitizes draft steps", () => {
  assert.deepEqual(P2.normalizeStepsDraft([{ usage: 4, holdMs: 30, gapMs: 20, junk: true }]), [{ usage: 4, holdMs: 30, gapMs: 20 }]);
  assert.deepEqual(P2.normalizeStepsDraft(undefined), []);
  assert.throws(() => P2.normalizeStepsDraft([{ usage: 4, holdMs: -1, gapMs: 20 }]), RangeError);
  assert.throws(() => P2.normalizeStepsDraft([{ usage: 255, holdMs: 1, gapMs: 20 }]), RangeError);
});
