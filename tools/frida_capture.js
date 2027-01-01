// Logs HID-related Win32 calls from the installed LT104 control application.
// The mutating calls are optionally suppressed so startup can be observed without changing the keyboard.
const cfg = typeof CONFIG === 'undefined' ? { blockWrites: true } : CONFIG;
const hidHandles = new Set();
const vhidHandles = new Set();
const recent = [];
const MAX = 512;
const getFinalPath = new NativeFunction(Module.getGlobalExportByName('GetFinalPathNameByHandleW'), 'uint32', ['pointer', 'pointer', 'uint32', 'uint32']);

function finalPath(h) {
  try {
    const b = Memory.alloc(1040);
    const n = getFinalPath(h, b, 520, 2);
    return (n > 0 && n < 520) ? b.readUtf16String() : '';
  } catch (e) { return ''; }
}

function log(event, fields) {
  const msg = Object.assign({ event }, fields || {});
  send(msg);
}

function preview(p, n) {
  if (p.isNull() || n <= 0) return '';
  try { return p.readByteArray(Math.min(n, MAX)).byteLength ? Array.from(new Uint8Array(p.readByteArray(Math.min(n, MAX)))).map(x => x.toString(16).padStart(2, '0')).join(' ') : ''; } catch (e) { return '<unreadable ' + e + '>'; }
}

function caller(returnAddress) {
  try { return DebugSymbol.fromAddress(returnAddress).toString(); } catch (e) { return String(returnAddress); }
}

function hookHid(name, isWrite) {
  let addr;
  try { addr = Module.getGlobalExportByName(name); } catch (e) { log('missing', { api: name }); return; }
  Interceptor.attach(addr, {
    onEnter(args) {
      this.name = name;
      this.handle = args[0].toString();
      this.hptr = args[0];
      this.devicePath = finalPath(args[0]);
      this.buf = args[1];
      this.len = (name === 'HidD_GetAttributes') ? 12 : ((name === 'HidD_GetPreparsedData') ? 4 : args[2].toInt32());
      if (name === 'HidD_GetPreparsedData') this.len = 4;
      this.before = (name === 'HidD_GetPreparsedData') ? '' : preview(this.buf, this.len);
      this.bt = caller(this.returnAddress);
      this.willBlock = isWrite && cfg.blockWrites;
      if (name === 'HidD_GetPreparsedData' && hidHandles.size && !cfg.allHid) this.silent = true;
    },
    onLeave(retval) {
      if (this.silent) return;
      if (this.willBlock) retval.replace(1);
      let after;
      if (!isWrite && retval.toInt32() !== 0 && this.name !== 'HidD_GetPreparsedData') after = preview(this.buf, this.len);
      log(this.name, {
        handle: this.handle, devicePath: this.devicePath, len: this.len, before: this.before, after,
        retval: this.name === 'HidD_GetPreparsedData' ? undefined : retval.toInt32(), blocked: !!this.willBlock, caller: this.bt
      });
    }
  });
}

['HidD_SetFeature', 'HidD_SetOutputReport'].forEach(n => hookHid(n, true));
['HidD_GetFeature', 'HidD_GetInputReport', 'HidD_GetAttributes', 'HidD_GetProductString',
 'HidD_GetManufacturerString', 'HidD_GetSerialNumberString', 'HidD_GetPreparsedData'].forEach(n => hookHid(n, false));

function hookCreate(names, wide) {
  for (const name of names) {
    let addr;
    try { addr = Module.getGlobalExportByName(name); } catch (e) { continue; }
    Interceptor.attach(addr, {
      onEnter(args) { this.path = wide ? args[0].readUtf16String() : args[0].readAnsiString(); this.name = name; },
      onLeave(retval) {
        const path = this.path || '';
        if (!/hid#|vhid/i.test(path)) return;
        const h = retval.toString();
        const invalid = retval.toInt32() === -1;
        if (!invalid) {
          hidHandles.add(h);
          if (/vhidflt/i.test(path)) vhidHandles.add(h);
        }
        log(name, { path, handle: h, ok: !invalid, caller: caller(this.returnAddress) });
      }
    });
  }
}
hookCreate(['CreateFileW'], true);
hookCreate(['CreateFileA'], false);

let wfAddr = Module.getGlobalExportByName('WriteFile');
Interceptor.attach(wfAddr, {
  onEnter(args) {
    this.h = args[0].toString();
    if (!hidHandles.has(this.h)) return;
    this.len = args[2].toInt32();
    this.buf = preview(args[1], this.len);
    this.lpWritten = args[3];
    this.willBlock = !!cfg.blockWrites;
    this.bt = caller(this.returnAddress);
  },
  onLeave(retval) {
    if (!hidHandles.has(this.h)) return;
    if (this.willBlock) {
      retval.replace(1);
      if (!this.lpWritten.isNull()) { try { this.lpWritten.writeU32(this.len); } catch (e) {} }
    }
      log('WriteFile', { handle: this.h, len: this.len, before: this.buf, retval: retval.toInt32(), blocked: this.willBlock, caller: this.bt });
  }
});

let dioAddr = Module.getGlobalExportByName('DeviceIoControl');
Interceptor.attach(dioAddr, {
  onEnter(args) {
    this.h = args[0].toString();
    if (!vhidHandles.has(this.h)) return;
    this.code = args[1].toInt32();
    this.inLen = args[3].toInt32();
    this.inBuf = preview(args[2], this.inLen);
    this.outBuf = args[4];
    this.outLen = args[5].toInt32();
    this.bt = caller(this.returnAddress);
  },
  onLeave(retval) {
    if (!vhidHandles.has(this.h)) return;
    log('DeviceIoControl', { handle: this.h, code: '0x' + (this.code >>> 0).toString(16), inLen: this.inLen, outLen: this.outLen,
      before: this.inBuf, after: preview(this.outBuf, this.outLen), retval: retval.toInt32(), caller: this.bt });
  }
});

let chAddr = Module.getGlobalExportByName('CloseHandle');
Interceptor.attach(chAddr, {
  onEnter(args) {
    const h = args[0].toString();
    if (hidHandles.has(h)) log('CloseHandle', { handle: h });
    hidHandles.delete(h); vhidHandles.delete(h);
  }
});

log('agent_ready', { blockWrites: !!cfg.blockWrites, modules: Process.enumerateModules().slice(0, 8).map(m => m.name + '@' + m.base) });
