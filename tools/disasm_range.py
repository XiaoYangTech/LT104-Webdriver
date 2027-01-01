"""Local read-only disassembly of the installed LT104 control application."""
import argparse
import sys
import types
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "vendor" / "capstone32"))
import pefile  # noqa: E402

shim = types.ModuleType("pkg_resources")
shim.resource_filename = lambda package, name: str(ROOT / "vendor" / "capstone32" / "capstone" / name)
sys.modules["pkg_resources"] = shim
import capstone  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("start", type=lambda v: int(v, 0))
p.add_argument("end", type=lambda v: int(v, 0))
p.add_argument("--pe", default=r"D:\Software\LT104\DeviceDriver.exe")
a = p.parse_args()
pe = pefile.PE(a.pe)
base = pe.OPTIONAL_HEADER.ImageBase
image = pe.get_memory_mapped_image()
md = capstone.Cs(capstone.CS_ARCH_X86, capstone.CS_MODE_32)
for ins in md.disasm(image[a.start - base:a.end - base], a.start):
    print(f"{ins.address:08x}: {ins.bytes.hex():20} {ins.mnemonic:8} {ins.op_str}")
