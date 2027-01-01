"""Attach to a freshly spawned installed LT104 driver, log HID traffic, then close it."""
import argparse
import json
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor" / "frida"))
import frida  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("--seconds", type=float, default=5.0)
p.add_argument("--allow-writes", action="store_true")
p.add_argument("--out", default="evidence/frida-startup.jsonl")
p.add_argument("--app", default=r"D:\Software\LT104\DeviceDriver.exe")
p.add_argument("--attach", action="store_true", help="attach to an already running app; never terminate it")
p.add_argument("--all-hid", action="store_true", help="include enumeration-only HidD_GetPreparsedData events")
a = p.parse_args()

events = []
out = ROOT / a.out
out.parent.mkdir(exist_ok=True)
outf = out.open("w", encoding="utf-8")
outf.write(f"# source={a.app} allow_writes={a.allow_writes} seconds={a.seconds}\n")
outf.flush()
source = (ROOT / "tools" / "frida_capture.js").read_text(encoding="utf-8")
cfg = json.dumps({"blockWrites": not a.allow_writes, "allHid": a.all_hid})
source = f"const CONFIG = {cfg};\n" + source

if a.attach:
    dev = frida.get_local_device()
    candidates = [p for p in dev.enumerate_processes() if p.name.lower() == "devicedriver.exe"]
    if not candidates:
        raise SystemExit("DeviceDriver.exe is not running")
    pid = candidates[0].pid
else:
    pid = frida.spawn([a.app], cwd=str(Path(a.app).parent))
session = frida.attach(pid)
script = session.create_script(source)

def on_message(message, data):
    if message.get("type") == "send":
        payload = message["payload"]
        payload["t"] = round(time.monotonic() - t0, 3)
        events.append(payload)
        outf.write(json.dumps(payload, ensure_ascii=False) + "\n")
        outf.flush()
        if payload.get("event") in ("HidD_SetFeature", "HidD_GetFeature", "WriteFile", "DeviceIoControl", "HidD_SetOutputReport"):
            print(json.dumps({k: payload.get(k) for k in ("t", "event", "handle", "len", "code", "before", "after", "retval", "blocked", "caller")}, ensure_ascii=False), flush=True)
    else:
        print("FRIDA", message, file=sys.stderr)

script.on("message", on_message)
t0 = time.monotonic()
script.load()
if not a.attach:
    frida.resume(pid)
try:
    end = time.monotonic() + a.seconds
    while time.monotonic() < end:
        time.sleep(min(0.2, max(0, end - time.monotonic())))
finally:
    try:
        session.detach()
    except Exception:
        pass
    if not a.attach:
        try:
            frida.kill(pid)
        except Exception:
            pass

outf.close()
print(f"saved {len(events)} events -> {out}")
