/*
 * LT104 (VID 1A2C / PID 8280) lighting protocol.
 *
 * Evidence: DeviceDriver.exe Beta 1.0.3.1, FUN_0041a500 at 0x41a500.
 * The desktop driver sends a 64-byte feature report through FUN_00435fd0 ->
 * FUN_00437550 -> HidD_SetFeature. This module reproduces only that verified
 * lighting command family. Experimental command families stay out of the UI.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.LT104Protocol = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  const DEVICE = Object.freeze({
    vendorId: 0x1a2c,
    productId: 0x8280,
    usagePage: 0xff01,
    usage: 0x0001,
    reportId: 0x07,
    packetLength: 64,
    payloadLength: 63,
    collectionSelector: "col07",
  });

  // IDs and ordering come from layouts/KB-K102.xml; labels from language/2052.lan.
  const MODES = Object.freeze([
    { id: 1,  key: 501, name: "常亮",     en: "Steady",       effect: "solid",       note: "单色常亮，适合安静的桌面。", palette: ["#66e3ff", "#3b82f6"] },
    { id: 3,  key: 503, name: "呼吸",     en: "Breathing",    effect: "breathing",   note: "光色缓慢明暗交替，像在呼吸。", palette: ["#ff8a4c", "#ff3d81"] },
    { id: 4,  key: 504, name: "大风车",   en: "Windmill",     effect: "windmill",    note: "四叶风车式旋转扫光。", palette: ["#ffd166", "#ff6a2b"] },
    { id: 5,  key: 505, name: "随波逐流", en: "Drifting",     effect: "wave",        note: "连续波纹横穿键区，官方默认模式。", palette: ["#56f0ff", "#3b82f6"] },
    { id: 6,  key: 506, name: "流光模式", en: "Stream",       effect: "stream",      note: "流动的线状色带沿键盘铺开。", palette: ["#5eead4", "#0ea5e9"] },
    { id: 7,  key: 507, name: "流光溢彩", en: "Iridescent",   effect: "iridescent",  note: "多色渐变在整片键区间流动。", palette: ["#fb7185", "#a78bfa", "#38bdf8"] },
    { id: 8,  key: 508, name: "滴水涟漪", en: "Ripples",      effect: "ripples",     note: "从中心向外扩散的水滴涟漪。", palette: ["#67e8f9", "#2563eb"] },
    { id: 9,  key: 509, name: "点彩夺目", en: "Confetti",     effect: "confetti",    note: "多色光点随机闪烁、错落跳动。", palette: ["#fb7185", "#facc15", "#34d399", "#60a5fa"] },
    { id: 10, key: 510, name: "一触即发", en: "Trigger",      effect: "trigger",     note: "蓄势后整区瞬间点亮。", palette: ["#f97316", "#facc15"] },
    { id: 11, key: 511, name: "踏雪无痕", en: "Trail",        effect: "trail",       note: "清冷足迹感，尾迹逐渐消散。", palette: ["#e0f2fe", "#60a5fa"] },
    { id: 12, key: 512, name: "按键涟漪", en: "Key Ripple",   effect: "keyripple",   note: "以当前按键为中心的扩散反馈。", palette: ["#22d3ee", "#818cf8"] },
    { id: 13, key: 513, name: "花开富贵", en: "Bloom",        effect: "bloom",       note: "从中心向四周层层绽放。", palette: ["#fb7185", "#f472b6", "#fbbf24"] },
    { id: 14, key: 514, name: "跑马灯效", en: "Marquee",      effect: "marquee",     note: "高亮灯带沿键盘循环跑动。", palette: ["#fde047", "#fb923c"] },
    { id: 15, key: 515, name: "旋转风暴", en: "Storm",        effect: "storm",       note: "快速回旋的多色风暴。", palette: ["#818cf8", "#22d3ee", "#f472b6"] },
    { id: 16, key: 516, name: "蛇形跑马", en: "Serpentine",   effect: "serpentine",  note: "蛇形折返，一排排扫过键区。", palette: ["#4ade80", "#2dd4bf"] },
    { id: 17, key: 517, name: "繁星点点", en: "Starlight",    effect: "starlight",   note: "星点散布，亮度各自闪烁。", palette: ["#e0e7ff", "#93c5fd"] },
    { id: 18, key: 518, name: "川流不息", en: "Endless Flow", effect: "flow",        note: "方向一致的连续流光。", palette: ["#38bdf8", "#2dd4bf"] },
    { id: 19, key: 519, name: "斜拉变换", en: "Diagonal",     effect: "diagonal",    note: "斜向扫过键区的拉伸色带。", palette: ["#c084fc", "#38bdf8"] },
    { id: 20, key: 520, name: "正弦光波", en: "Sine Wave",    effect: "sine",        note: "平滑的正弦波形起伏。", palette: ["#34d399", "#22d3ee", "#818cf8"] },
    { id: 21, key: 100, name: "音乐律动", en: "Audio Rhythm", effect: "audio",       note: "固件音乐模式；实时幅度需桌面音频采集，本网页仅下发模式入口并展示节拍预演。", palette: ["#fb7185", "#f59e0b", "#22d3ee"] },
  ]);

  const LIMITS = Object.freeze({
    brightness: { min: 1, max: 6, default: 6 },
    speed: { min: 1, max: 5, default: 4 },
    direction: { min: 0, max: 255, default: 0 },
    colorIndex: { min: 0, max: 15, default: 0 },
    colorSelector: { min: 0, max: 255, default: 0 },
  });

  function integerInRange(name, value, min, max) {
    if (!Number.isInteger(value) || value < min || value > max) {
      throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
    }
    return value;
  }

  function modeById(id) {
    return MODES.find((mode) => mode.id === id) || null;
  }

  /**
   * FUN_0041a500, firmware branch *(KB+0x4a4) < 200:
   *   07 FF FF | mode-1 | brightness-1 | ((colorIndex<<4 | speed)-1) | colorSelector | direction
   * A zero brightness or zero packed speed/colorIndex stays zero (the binary
   * only subtracts one when the value is non-zero).
   */
  function buildLightPacket(options) {
    const input = options || {};
    const mode = input.mode === undefined ? 5 : input.mode;
    modeById(mode);
    if (!modeById(mode)) throw new RangeError(`unsupported LT104 lighting mode: ${mode}`);
    const brightness = integerInRange("brightness", input.brightness === undefined ? 6 : input.brightness, 0, 256);
    const speed = integerInRange("speed", input.speed === undefined ? 4 : input.speed, 0, 15);
    const direction = integerInRange("direction", input.direction === undefined ? 0 : input.direction, 0, 255);
    const colorIndex = integerInRange("colorIndex", input.colorIndex === undefined ? 0 : input.colorIndex, 0, 15);
    const colorSelector = integerInRange("colorSelector", input.colorSelector === undefined ? 0 : input.colorSelector, 0, 255);
    const packet = new Uint8Array(DEVICE.packetLength);
    const packed = ((colorIndex & 0x0f) << 4) | (speed & 0x0f);
    packet[0] = 0x07;
    packet[1] = 0xff;
    packet[2] = 0xff;
    packet[3] = mode - 1;
    packet[4] = brightness === 0 ? 0 : brightness - 1;
    packet[5] = packed === 0 ? 0 : packed - 1;
    packet[6] = colorSelector;
    packet[7] = direction;
    return packet;
  }

  function toHex(packet, grouped) {
    const bytes = Array.from(packet, (byte) => byte.toString(16).padStart(2, "0"));
    if (grouped) {
      const head = bytes.slice(0, 8).join(" ");
      const tail = bytes.slice(8, 16).join(" ");
      return `${head}  ${tail}  …  ${bytes.length} bytes`;
    }
    return bytes.join(" ");
  }

  /**
   * WebHID reports the feature payload from the HID descriptor as 7 bytes
   * (reportCount 7 x reportSize 8) under Report ID 7. Pass that ID separately
   * and only bytes 1..7 of the native packet. Chromium prepends the report ID
   * on the wire, producing the same 8-byte frame the firmware parses:
   *   07 | FF FF | mode-1 | brightness-1 | packed-1 | colorSelector | direction
   * Larger buffers (the desktop driver's zero-padded 64 bytes) are rejected.
   */
  function toWebHidReport(packet) {
    if (!(packet instanceof Uint8Array) || packet.length !== DEVICE.packetLength) {
      throw new TypeError("expected a 64-byte Uint8Array including Report ID 7");
    }
    if (packet[0] !== DEVICE.reportId) throw new RangeError("packet must start with Report ID 0x07");
    return { reportId: DEVICE.reportId, data: packet.slice(1, 8) };
  }

  function decodeLightPacket(packet) {
    if (!(packet instanceof Uint8Array) || packet.length !== 64) {
      throw new TypeError("expected a 64-byte Uint8Array");
    }
    if (packet[0] !== 0x07 || packet[1] !== 0xff || packet[2] !== 0xff) return null;
    // Zero is the minimum on the wire: both brightness-1 and
    // (colorIndex<<4 | speed)-1 wrap down to 0 for the lowest UI step.
    const packed = packet[5] + 1;
    return {
      family: "lighting",
      mode: packet[3] + 1,
      brightness: packet[4] + 1,
      speed: packed & 0x0f,
      colorIndex: (packed >> 4) & 0x0f,
      colorSelector: packet[6],
      direction: packet[7],
    };
  }

  // Research catalogue used by the protocol reference; NOT sent by the web UI.
  const RESEARCH_FAMILIES = Object.freeze([
    { prefix: "07 01 23 45 67", name: "批量配置起始", evidence: "FUN_0041ca90", confidence: "静态确定前缀；载荷封装未完整验证" },
    { prefix: "07 88 …", name: "自定义按键/宏区块", evidence: "FUN_0041ca90 / 0x8807 tokens", confidence: "结构与编码研究项" },
    { prefix: "07 ab cd ef", name: "批量配置提交", evidence: "FUN_0041ca90", confidence: "静态确定前缀" },
    { prefix: "07 76 54 32 10", name: "配置同步分隔", evidence: "FUN_00411e30", confidence: "静态确定前缀" },
    { prefix: "07 99 …", name: "配置数据块", evidence: "FUN_00411e30", confidence: "结构与编码研究项" },
    { prefix: "07 fe dc ba 00", name: "配置同步结束", evidence: "FUN_00411e30", confidence: "静态确定前缀" },
    { prefix: "07 23 45 67 89 …", name: "音乐律动实时幅度", evidence: "FUN_0041a6e0 / 0x41a690", confidence: "音频采集链路未完整验证" },
    { prefix: "07 f0 aa 00 …", name: "配置分支旧固件控制", evidence: "FUN_00421040", confidence: "触发条件与副作用未完整验证" },
  ]);

  return { DEVICE, MODES, LIMITS, RESEARCH_FAMILIES, modeById, buildLightPacket, decodeLightPacket, toHex, toWebHidReport };
});
