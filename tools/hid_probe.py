"""Read-only Windows HID interface inventory (no report writes)."""
import ctypes as C
from ctypes import wintypes as W
import json
import sys
from pathlib import Path

hid = C.WinDLL("hid.dll")
setup = C.WinDLL("setupapi.dll", use_last_error=True)
k32 = C.WinDLL("kernel32", use_last_error=True)

class GUID(C.Structure):
    _fields_ = [("Data1", W.DWORD), ("Data2", W.WORD), ("Data3", W.WORD), ("Data4", C.c_ubyte * 8)]

class SP_DEVICE_INTERFACE_DATA(C.Structure):
    _fields_ = [("cbSize", W.DWORD), ("InterfaceClassGuid", GUID), ("Flags", W.DWORD), ("Reserved", C.c_void_p)]

class HIDD_ATTRIBUTES(C.Structure):
    _fields_ = [("Size", W.ULONG), ("VendorID", W.USHORT), ("ProductID", W.USHORT), ("VersionNumber", W.USHORT)]

class HIDP_CAPS(C.Structure):
    _fields_ = [("Usage", W.USHORT), ("UsagePage", W.USHORT),
                ("InputReportByteLength", W.USHORT), ("OutputReportByteLength", W.USHORT), ("FeatureReportByteLength", W.USHORT),
                ("Reserved", W.USHORT * 17), ("NumberLinkCollectionNodes", W.USHORT),
                ("NumberInputButtonCaps", W.USHORT), ("NumberInputValueCaps", W.USHORT), ("NumberInputDataIndices", W.USHORT),
                ("NumberOutputButtonCaps", W.USHORT), ("NumberOutputValueCaps", W.USHORT), ("NumberOutputDataIndices", W.USHORT),
                ("NumberFeatureButtonCaps", W.USHORT), ("NumberFeatureValueCaps", W.USHORT), ("NumberFeatureDataIndices", W.USHORT)]

setup.SetupDiGetClassDevsW.argtypes = [C.POINTER(GUID), W.LPCWSTR, W.HWND, W.DWORD]
setup.SetupDiGetClassDevsW.restype = C.c_void_p
setup.SetupDiEnumDeviceInterfaces.argtypes = [C.c_void_p, C.c_void_p, C.POINTER(GUID), W.DWORD, C.POINTER(SP_DEVICE_INTERFACE_DATA)]
setup.SetupDiGetDeviceInterfaceDetailW.argtypes = [C.c_void_p, C.POINTER(SP_DEVICE_INTERFACE_DATA), C.c_void_p, W.DWORD, C.POINTER(W.DWORD), C.c_void_p]
setup.SetupDiDestroyDeviceInfoList.argtypes = [C.c_void_p]
k32.CreateFileW.argtypes = [W.LPCWSTR, W.DWORD, W.DWORD, C.c_void_p, W.DWORD, W.DWORD, W.HANDLE]
k32.CreateFileW.restype = W.HANDLE
k32.CloseHandle.argtypes = [W.HANDLE]
hid.HidD_GetAttributes.argtypes = [W.HANDLE, C.POINTER(HIDD_ATTRIBUTES)]
hid.HidD_GetPreparsedData.argtypes = [W.HANDLE, C.POINTER(C.c_void_p)]
hid.HidD_FreePreparsedData.argtypes = [C.c_void_p]
hid.HidP_GetCaps.argtypes = [C.c_void_p, C.POINTER(HIDP_CAPS)]
hid.HidD_GetProductString.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]
hid.HidD_GetManufacturerString.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]
hid.HidD_GetSerialNumberString.argtypes = [W.HANDLE, C.c_void_p, W.ULONG]

def wide(fn, h):
    buf = C.create_unicode_buffer(260)
    return buf.value if fn(h, buf, C.sizeof(buf)) else ""

guid = GUID(0x4D1E55B2, 0xF16F, 0x11CF, (C.c_ubyte * 8)(0x88, 0xCB, 0, 0x11, 0x11, 0, 0, 0x30))
devs = setup.SetupDiGetClassDevsW(C.byref(guid), None, None, 0x12)
out = []
if devs in (None, C.c_void_p(-1).value):
    raise C.WinError(C.get_last_error())
i = 0
try:
    while True:
        iface = SP_DEVICE_INTERFACE_DATA()
        iface.cbSize = C.sizeof(iface)
        if not setup.SetupDiEnumDeviceInterfaces(devs, None, C.byref(guid), i, C.byref(iface)):
            break
        i += 1
        buf = C.create_string_buffer(2048)
        need = W.DWORD()
        C.c_uint32.from_buffer(buf).value = 8 if C.sizeof(C.c_void_p) == 8 else 6
        if not setup.SetupDiGetDeviceInterfaceDetailW(devs, C.byref(iface), buf, len(buf), C.byref(need), None):
            continue
        path = C.wstring_at(C.addressof(buf) + 4)
        h = k32.CreateFileW(path, 0, 3, None, 3, 0, None)  # zero-access query only
        rec = {"path": path, "open": h != W.HANDLE(-1).value}
        if rec["open"]:
            attr = HIDD_ATTRIBUTES(); attr.Size = C.sizeof(attr)
            if hid.HidD_GetAttributes(h, C.byref(attr)):
                rec.update(vid=f"{attr.VendorID:04X}", pid=f"{attr.ProductID:04X}", version=f"{attr.VersionNumber:04X}")
            rec["manufacturer"] = wide(hid.HidD_GetManufacturerString, h)
            rec["product"] = wide(hid.HidD_GetProductString, h)
            rec["serial"] = wide(hid.HidD_GetSerialNumberString, h)
            pp = C.c_void_p()
            if hid.HidD_GetPreparsedData(h, C.byref(pp)):
                caps = HIDP_CAPS()
                nt = hid.HidP_GetCaps(pp, C.byref(caps))
                hid.HidD_FreePreparsedData(pp)
                rec["caps_status"] = hex(nt & 0xFFFFFFFF)
                rec["caps"] = {k: getattr(caps, k) for k, _ in caps._fields_ if k not in ("Reserved", "NumberLinkCollectionNodes", "NumberInputButtonCaps", "NumberInputValueCaps", "NumberInputDataIndices", "NumberOutputButtonCaps", "NumberOutputValueCaps", "NumberOutputDataIndices", "NumberFeatureButtonCaps", "NumberFeatureValueCaps", "NumberFeatureDataIndices")}
            k32.CloseHandle(h)
        out.append(rec)
finally:
    setup.SetupDiDestroyDeviceInfoList(devs)

Path("evidence").mkdir(exist_ok=True)
dest = Path("evidence/hid-devices.json")
dest.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
for rec in out:
    c = rec.get("caps", {})
    print(f"{rec.get('vid','----')}:{rec.get('pid','----')} v{rec.get('version','')} up={c.get('UsagePage','-')} u={c.get('Usage','-')} in={c.get('InputReportByteLength','-')} out={c.get('OutputReportByteLength','-')} feat={c.get('FeatureReportByteLength','-')} {rec.get('product','')} [{rec['path'].split('#',1)[-1]}]")
