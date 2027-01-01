"""Convert the installed LT104 layout metadata into a plain JS array for the web UI."""
import html
import json
import re
from pathlib import Path

SRC = Path(r"D:\Software\LT104\layouts\KB-K102.xml")
raw = SRC.read_text(encoding="utf-8-sig")
keys = []
for match in re.finditer(r"<key\s+([^>]+?)\s*/>", raw):
    attrs = dict(re.findall(r'([\w]+)\s*=\s*"([^"]*)"', match.group(1)))
    if not attrs.get("rect"):
        continue
    x, y, w, h = (int(p.strip()) for p in attrs["rect"].split("#"))
    if not w or not h:
        continue
    keys.append({
        "code": attrs["code"],
        "name": html.unescape(attrs["name"]),
        "desc": html.unescape(attrs.get("desc", attrs["name"])),
        "keyIndex": int(attrs["key_index"]),
        "lightIndex": int(attrs["light_index"]),
        "x": x, "y": y, "w": w, "h": h,
        "rowCol": attrs.get("row_col", ""),
    })
assert len(keys) == 104, len(keys)
out = Path(__file__).resolve().parent.parent / "web"
out.mkdir(exist_ok=True)
(out / "layout.js").write_text(
    "// Generated from layouts/KB-K102.xml shipped with LT104 Beta 1.0.3.1.\n"
    "window.LT104_LAYOUT = " + json.dumps(keys, ensure_ascii=False, separators=(",", ":")) + ";\n",
    encoding="utf-8",
)
print(f"{len(keys)} keys -> {out / 'layout.js'}")
