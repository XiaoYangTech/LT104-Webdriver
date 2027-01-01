"""Package the portable source, article, tests and compact evidence (never vendor/)."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parent.parent
PREFIX = "lt104-web-driver"
INCLUDE = [
    "README.md",
    "LICENSE",
    "package.json",
    "docs/protocol.md",
    "post/吾爱破解-LT104网页驱动逆向实录.md",
    "web/index.html", "web/styles.css", "web/phase2.css", "web/protocol.js", "web/phase2-protocol.js", "web/app.js", "web/phase2.js", "web/shell.js", "web/layout.js",
    "tests/protocol.test.js", "tests/phase2-protocol.test.js",
    "tools/build_layout.py", "tools/dump_pe_strings.py", "tools/hid_probe.py", "tools/hid_feature_read.py",
    "tools/frida_capture.py", "tools/frida_capture.js", "tools/ui_smoke.mjs", "tools/webhid_inspect.mjs",
    "tools/ui_phase2_smoke.mjs", "tools/rea_mcp.py", "tools/disasm_range.py", "tools/build_release.py",
    "evidence/manifest.json", "evidence/hid-devices.json", "evidence/ui-smoke.json", "evidence/ui-phase2-smoke.json", "evidence/phase2-native-probe.json",
    "evidence/rea-phase2-pseudo.txt", "evidence/rea-phase2-functions/0x41ca90.txt", "evidence/rea-phase2-functions/0x411e30.txt",
    "evidence/rea-phase2-functions/0x41cf90.txt", "evidence/rea-phase2-functions/0x41c710.txt", "evidence/rea-phase2-functions/0x41c590.txt",
    "evidence/rea-phase2-functions/0x41a690.txt", "evidence/rea-phase2-functions/0x41a6e0.txt", "evidence/rea-phase2-functions/0x405c30.txt",
    "evidence/rea-phase2-functions/0x405970.txt", "evidence/rea-phase2-functions/0x4065f0.txt", "evidence/rea-phase2-functions/0x404820.txt",
    "evidence/rea-reset-findings.md",
    "evidence/webhid-inspect.json", "evidence/webhid-live.json",
    "evidence/frida-startup-blocked.jsonl", "evidence/frida-ui-blocked.jsonl",
    "evidence/screenshots/01-desktop-default.png", "evidence/screenshots/02-desktop-confetti.png",
    "evidence/screenshots/03-mobile.png", "evidence/screenshots/04-edge-connected.png",
    "evidence/screenshots/07-phase2-audio.png", "evidence/screenshots/08-phase2-macros.png",
    "evidence/screenshots/09-phase2-mobile.png", "evidence/screenshots/10-phase2-backup.png",
]
out = ROOT / "release" / "lt104-web-driver.zip"
out.parent.mkdir(exist_ok=True)
with ZipFile(out, "w", ZIP_DEFLATED, compresslevel=9) as z:
    for relative in INCLUDE:
        path = ROOT / relative
        assert path.is_file(), path
        z.write(path, f"{PREFIX}/{relative}")
with ZipFile(out) as z:
    bad = z.testzip()
    assert bad is None, bad
    print(f"{out} · {out.stat().st_size:,} bytes · {len(z.infolist())} files · integrity OK")
