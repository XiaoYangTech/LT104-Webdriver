"""Read-only PE helper: print strings mapped to virtual addresses in a range."""
import argparse
import re
import pefile

p = argparse.ArgumentParser()
p.add_argument("pe")
p.add_argument("--start", type=lambda s: int(s, 0), default=0)
p.add_argument("--end", type=lambda s: int(s, 0), default=1 << 64)
p.add_argument("--min", type=int, default=4)
p.add_argument("--wide", action="store_true")
a = p.parse_args()
img = pefile.PE(a.pe)
for sec in img.sections:
    va = img.OPTIONAL_HEADER.ImageBase + sec.VirtualAddress
    data = sec.get_data()
    lo = max(0, a.start - va)
    hi = min(len(data), a.end - va)
    if lo >= hi:
        continue
    chunk = data[lo:hi]
    if a.wide:
        pat = rb"(?:[\x20-\x7e]\x00){%d,}\x00\x00" % a.min
        for m in re.finditer(pat, chunk, re.S):
            print(f"{va + lo + m.start():#010x}  {m.group()[:-2].decode('utf-16le')}")
    else:
        pat = rb"[\x20-\x7e]{%d,}" % a.min
        for m in re.finditer(pat, chunk):
            print(f"{va + lo + m.start():#010x}  {m.group().decode('ascii')}")
