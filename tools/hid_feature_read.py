"""Read-only HidD_GetFeature probe for the LT104 vendor collections."""
import ctypes as C
from ctypes import wintypes as W
import json
from pathlib import Path

k32 = C.WinDLL("kernel32", use_last_error=True)
hid = C.WinDLL("hid.dll", use_last_error=True)
k32.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, C.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
k32.CreateFileW.restype = W.HANDLE
k32.CloseHandle.argtypes = [W.HANDLE]
hid.HidD_GetFeature.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]
hid.HidD_GetFeature.restype = W.BOOL
hid.HidD_GetInputReport.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]
hid.HidD_GetInputReport.restype = W.BOOL

paths = json.loads(Path("evidence/hid-devices.json").read_text(encoding="utf-8"))
targets = [r for r in paths if r.get("vid") in ("1A2C", "DEED") and (
    (r.get("vid") == "1A2C" and r.get("caps", {}).get("UsagePage") == 0xFF01) or
    ("col05" in r["path"].lower() and r.get("vid") == "DEED"))]
for r in targets:
    h = k32.CreateFileW(r["path"], 0xC0000000, 3, None, 3, 0, None)
    ok = h != W.HANDLE(-1).value
    print(r["vid"], r["pid"], "open_rw", ok, "caps", r.get("caps"))
    if not ok:
        print("  open error", C.get_last_error())
        continue
    for n in (8, 64, 65):
        buf = C.create_string_buffer(n)
        C.set_last_error(0)
        ok = hid.HidD_GetFeature(h, buf, n)
        print(f"  GetFeature({n}): {bool(ok)} error={C.get_last_error()} data={buf.raw.hex(' ')}")
    k32.CloseHandle(h)
