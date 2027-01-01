"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const P = require("../web/protocol.js");

const hex = (packet, count = 8) => Array.from(packet.slice(0, count), (b) => b.toString(16).padStart(2, "0")).join(" ");

test("device identity matches the installed LT104 descriptor", () => {
  assert.equal(P.DEVICE.vendorId, 0x1a2c);
  assert.equal(P.DEVICE.productId, 0x8280);
  assert.equal(P.DEVICE.usagePage, 0xff01);
  assert.equal(P.DEVICE.reportId, 0x07);
  assert.equal(P.DEVICE.packetLength, 64);
  assert.equal(P.MODES.length, 20);
  assert.equal(P.modeById(5).name, "随波逐流");
  assert.equal(P.modeById(21).name, "音乐律动");
});

test("default draft reproduces the official driver's observed lighting report", () => {
  const packet = P.buildLightPacket({ mode: 5, brightness: 6, speed: 4 });
  assert.equal(hex(packet), "07 ff ff 04 05 03 00 00");
  assert.equal(packet.length, 64);
  assert.ok(packet.slice(8).every((b) => b === 0));
});

test("each field follows the confirmed subtract-one encoding", () => {
  const packet = P.buildLightPacket({
    mode: 21, brightness: 1, speed: 5, direction: 2, colorIndex: 3, colorSelector: 0x11,
  });
  assert.deepEqual(Array.from(packet.slice(0, 8)), [0x07, 0xff, 0xff, 20, 0, 0x34, 0x11, 2]);
});

test("zero brightness and zero packed speed/color stay zero", () => {
  assert.deepEqual(
    Array.from(P.buildLightPacket({ mode: 1, brightness: 0, speed: 0, colorIndex: 0 }).slice(0, 8)),
    [7, 0xff, 0xff, 0, 0, 0, 0, 0],
  );
});

test("decode round-trips every supported mode and ordinary UI values", () => {
  for (const mode of P.MODES) {
    for (const brightness of [1, 3, 6]) {
      for (const speed of [1, 3, 5]) {
        const input = { mode: mode.id, brightness, speed, direction: 0, colorIndex: 0, colorSelector: 0 };
        assert.deepEqual(P.decodeLightPacket(P.buildLightPacket(input)), {
          family: "lighting", mode: mode.id, brightness, speed, colorIndex: 0, direction: 0, colorSelector: 0,
        });
      }
    }
  }
});

test("unknown modes and non-integer values are rejected before transport", () => {
  assert.throws(() => P.buildLightPacket({ mode: 2, brightness: 6, speed: 4 }), RangeError);
  assert.throws(() => P.buildLightPacket({ mode: 22, brightness: 6, speed: 4 }), RangeError);
  assert.throws(() => P.buildLightPacket({ mode: 5, brightness: 3.5, speed: 4 }), RangeError);
  assert.throws(() => P.buildLightPacket({ mode: 5, brightness: 6, speed: 16 }), RangeError);
  assert.throws(() => P.buildLightPacket({ mode: 5, brightness: 6, speed: 4, colorIndex: -1 }), RangeError);
});

test("hex formatter exposes the eight meaningful bytes", () => {
  const packet = P.buildLightPacket({ mode: 9, brightness: 6, speed: 4 });
  assert.match(P.toHex(packet, true), /^07 ff ff 08 05 03 00 00 /);
  assert.equal(P.toHex(packet).split(" ").length, 64);
});

test("WebHID transport sends Report ID 7 with the descriptor's seven-byte feature payload", () => {
  const packet = P.buildLightPacket({ mode: 5, brightness: 6, speed: 4 });
  const report = P.toWebHidReport(packet);
  assert.equal(report.reportId, 7);
  assert.equal(report.data.length, 7);
  assert.deepEqual(Array.from(report.data), [0xff, 0xff, 4, 5, 3, 0, 0]);
  assert.equal(packet[0], 0x07);
  assert.ok(packet.slice(8).every((byte) => byte === 0));
  assert.throws(() => P.toWebHidReport(new Uint8Array(63)), TypeError);
  assert.throws(() => P.toWebHidReport(new Uint8Array(64)), RangeError);
});
