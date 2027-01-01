"""Native, focus-free LT104 probe for the phase-two lighting commands.

Uses Python ctypes directly against the physical keyboard's 0xFF01/1 HID
collection. No UI is launched. The original lighting state (mode 5,
brightness 6, speed 4) is restored at the end.
"""
import ctypes as C
from ctypes import wintypes as W
import json
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
k = C.WinDLL("kernel32", use_last_error=True)
h = C.WinDLL("hid.dll", use_last_error=True)
k.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, C.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
k.CreateFileW.restype = W.HANDLE
k.CloseHandle.argtypes = [W.HANDLE]
h.HidD_SetFeature.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]
h.HidD_SetFeature.restype = W.BOOL

devices = json.loads((ROOT / "evidence" / "hid-devices.json").read_text(encoding="utf-8"))
target = next(d for d in devices if d.get("vid") == "1A2C" and d.get("pid") == "8280" and d.get("caps", {}).get("UsagePage") == 0xFF01)
handle = k.CreateFileW(target["path"], 0xC0000000, 3, None, 3, 0, None)
if handle == W.HANDLE(-1).value:
    raise C.WinError(C.get_last_error())

log = []

def packet(prefix, *fields):
    data = bytearray(64)
    data[:len(prefix)] = bytes(prefix)
    data[len(prefix):len(prefix) + len(fields)] = bytes(fields)
    return bytes(data)

def send(label, data):
    assert len(data) == 64
    buf = C.create_string_buffer(data, 64)
    C.set_last_error(0)
    ok = bool(h.HidD_SetFeature(handle, buf, 64))
    entry = {"label": label, "prefix": data[:8].hex(" "), "ok": ok, "winerror": C.get_last_error()}
    log.append(entry)
    time.sleep(0.06)
    return ok

DEFAULT_LIGHT = packet([7, 0xFF, 0xFF, 4, 5, 3, 0, 0])
AUDIO_LIGHT = packet([7, 0xFF, 0xFF, 20, 5, 3, 0, 0])  # mode 21, brightness 6, speed 4

try:
    send("baseline_restore", DEFAULT_LIGHT)
    send("audio_mode21_brightness6_speed4", AUDIO_LIGHT)
    for mode in (1, 2):
        for level in (0, 16, 96, 128, 200, 255):
            send(f"audio_frame_mode{mode}_level{level}", packet([7, 0x23, 0x45, 0x67, 0x89], mode, level, 0))
    send("restore_mode5", DEFAULT_LIGHT)
    send("custom_start_slot0", packet([7, 0x12, 0x34, 0x56, 0x78, 0x00, 0x00, 0]))
    send("custom_key_off_esc", packet([7, 0x12, 0x34, 0x56, 0x78, 0x29, 0x00, 0]))
    send("custom_key_off_q", packet([7, 0x12, 0x34, 0x56, 0x78, 0x14, 0x00, 0]))
    send("custom_stop_slot0", packet([7, 0x12, 0x34, 0x56, 0x78, 0xFE, 0x00, 0]))
    send("final_restore_mode5", DEFAULT_LIGHT)
finally:
    k.CloseHandle(handle)
    (ROOT / "evidence" / "phase2-native-probe.json").write_text(json.dumps(log, indent=2), encoding="utf-8")
    print(f"{sum(1 for x in log if x['ok'])}/{len(log)} HidD_SetFeature calls accepted; final restore: {log[-1]['ok']}")
