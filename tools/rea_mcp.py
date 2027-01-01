"""Call the locally installed REA MCP server directly over stdio.

Usage:
  python tools/rea_mcp.py list [filter]
  python tools/rea_mcp.py call TOOL '{"json":"arguments"}'
  python tools/rea_mcp.py batch '[{"name":"open_binary","arguments":{"path":"..."}}, ...]'
"""
import argparse
import json
import os
import queue
import subprocess
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
BUNDLE = Path(r"C:\Users\Admin\.dsh\plugins\rea-bundle")
VENDOR_NODE = BUNDLE / "vendor" / "node" / "node.exe"
SHIM = BUNDLE / "bin" / "rea-shim.mjs"


class ReaClient:
    def __init__(self):
        env = os.environ.copy()
        tmp = ROOT / "vendor" / "rea-tmp"
        tmp.mkdir(parents=True, exist_ok=True)
        env["TEMP"] = str(tmp)
        env["TMP"] = str(tmp)
        env["REA_BUNDLE_ROOT"] = str(BUNDLE)
        self.proc = subprocess.Popen(
            [str(VENDOR_NODE), str(SHIM), "mcp"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
            cwd=str(tmp), env=env, text=True, encoding="utf-8", errors="replace", bufsize=1,
        )
        self.lines = queue.Queue()
        self.err_lines = []
        threading.Thread(target=self._pump_stdout, daemon=True).start()
        threading.Thread(target=self._pump_stderr, daemon=True).start()
        self.seq = 0

    def _pump_stdout(self):
        for line in self.proc.stdout:
            self.lines.put(line)
        self.lines.put(None)

    def _pump_stderr(self):
        for line in self.proc.stderr:
            self.err_lines.append(line.rstrip())
            if len(self.err_lines) > 200:
                del self.err_lines[:50]

    def send(self, obj):
        self.proc.stdin.write(json.dumps(obj, ensure_ascii=False) + "\n")
        self.proc.stdin.flush()

    def request(self, method, params=None, timeout=180):
        self.seq += 1
        rid = self.seq
        self.send({"jsonrpc": "2.0", "id": rid, "method": method, "params": params or {}})
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            try:
                line = self.lines.get(timeout=0.5)
            except queue.Empty:
                if self.proc.poll() is not None and self.lines.empty():
                    raise RuntimeError(f"REA exited {self.proc.returncode}\n" + "\n".join(self.err_lines[-20:]))
                continue
            if line is None:
                raise RuntimeError("REA stdout closed\n" + "\n".join(self.err_lines[-20:]))
            line = line.strip()
            if not line:
                continue
            try:
                msg = json.loads(line)
            except json.JSONDecodeError:
                continue
            if msg.get("id") == rid:
                if "error" in msg:
                    raise RuntimeError(json.dumps(msg["error"], ensure_ascii=False)[:3000])
                return msg.get("result", {})
            # Ignore notifications / progress; they are not responses to us.
        raise TimeoutError(f"timed out after {timeout}s waiting for {method}")

    def start(self):
        result = self.request("initialize", {
            "protocolVersion": "2024-11-05", "capabilities": {},
            "clientInfo": {"name": "lt104-local-client", "version": "1.0"},
        }, timeout=60)
        self.send({"jsonrpc": "2.0", "method": "notifications/initialized", "params": {}})
        return result

    def close(self):
        try:
            self.proc.stdin.close()
        except Exception:
            pass
        try:
            self.proc.wait(timeout=5)
        except subprocess.TimeoutExpired:
            self.proc.terminate()
            try:
                self.proc.wait(timeout=3)
            except subprocess.TimeoutExpired:
                self.proc.kill()


def text_of(result):
    if isinstance(result, str):
        return result
    content = result.get("content") if isinstance(result, dict) else None
    if isinstance(content, list):
        parts = []
        for item in content:
            if item.get("type") == "text":
                parts.append(item.get("text", ""))
            else:
                parts.append(json.dumps(item, ensure_ascii=False))
        return "\n".join(parts)
    return json.dumps(result, ensure_ascii=False)


def call(client, name, arguments):
    text = text_of(client.request("tools/call", {"name": name, "arguments": arguments}, timeout=300))
    try:
        obj = json.loads(text)
        if isinstance(obj, dict) and "normalized_result" in obj:
            value = obj["normalized_result"]
            return value if isinstance(value, str) else json.dumps(value, ensure_ascii=False, indent=2)
    except (ValueError, TypeError):
        pass
    return text


def main():
    p = argparse.ArgumentParser()
    p.add_argument("mode", choices=["list", "call", "batch"])
    p.add_argument("tool", nargs="?")
    p.add_argument("arguments", nargs="?")
    p.add_argument("--out")
    a = p.parse_args()
    c = ReaClient()
    try:
        init = c.start()
        if a.mode == "list":
            tools = c.request("tools/list", {})["tools"]
            needle = (a.tool or "").lower()
            for t in tools:
                if not needle or needle in t["name"]:
                    print(t["name"])
        elif a.mode == "call":
            text = call(c, a.tool, json.loads(a.arguments or "{}"))
            if a.out:
                Path(a.out).write_text(text, encoding="utf-8")
                print(f"saved {len(text)} chars -> {a.out}")
            else:
                print(text)
        else:
            raw_calls = a.arguments or a.tool
            if not raw_calls or raw_calls == "-":
                raw_calls = sys.stdin.read()
            calls = json.loads(raw_calls)
            outputs = []
            for item in calls:
                text = call(c, item["name"], item.get("arguments", {}))
                outputs.append(text)
                print(f"[{item['name']}] {len(text)} chars", file=sys.stderr, flush=True)
            if a.out:
                Path(a.out).write_text("\n\n".join(outputs), encoding="utf-8")
    finally:
        c.close()


if __name__ == "__main__":
    main()
