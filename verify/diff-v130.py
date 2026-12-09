#!/usr/bin/env python3
"""核对 v1.3.0 候选文件与远端 main 的差异（只读，不推送）。"""
import base64
import difflib
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = Path("/home/hatch/workspace/pokemon-champions-app")
FILES = [
    "src/lib/points-presets.ts",
    "src/lib/compare-charts.ts",
    "src/lib/champions-items.ts",
    "scripts/gen-champions-items.mjs",
    "src/data/seed/item-zh-override.json",
    "src/tabs/calculator.ts",
    "src/tabs/calculator.css",
    "src/tabs/my-teams.ts",
    "src/tabs/upload.ts",
    "src/tabs/upload.css",
    "src/tabs/reference.ts",
    "src/lib/reference-data.ts",
    "src/lib/names.ts",
    "src/lib/pokeapi.ts",
    "src/tabs/dex.ts",
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    "verify/entry-v130-editor.ts",
    "verify/scenario-v130.mjs",
]

status, ref = call("GET", f"/repos/{REPO}/git/refs/heads/main")
assert status == 200, ref
base_sha = ref["object"]["sha"]
print("remote main:", base_sha)
status, tree = call("GET", f"/repos/{REPO}/git/trees/{base_sha}?recursive=1")
assert status == 200, tree
remote = {t["path"]: t["sha"] for t in tree.get("tree", []) if t["type"] == "blob"}

for p in FILES:
    local_path = PROJECT / p
    if not local_path.exists():
        print(f"MISSING LOCAL {p}")
        continue
    local = local_path.read_bytes()
    rsha = remote.get(p)
    if rsha is None:
        print(f"NEW {p} ({len(local)} bytes)")
        continue
    status, blob = call("GET", f"/repos/{REPO}/git/blobs/{rsha}")
    assert status == 200, (p, blob)
    remote_bytes = base64.b64decode(blob["content"])
    if remote_bytes == local:
        print(f"SAME {p} (no diff, will skip)")
        continue
    try:
        rlines = remote_bytes.decode().splitlines()
        llines = local.decode().splitlines()
        diff = list(difflib.unified_diff(rlines, llines, lineterm=""))
        adds = sum(1 for d in diff if d.startswith("+") and not d.startswith("+++"))
        dels = sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))
        print(f"DIFF {p}: +{adds} -{dels}")
        for d in diff[:40]:
            print("   ", d[:160])
        if len(diff) > 40:
            print(f"    ... ({len(diff) - 40} more diff lines)")
    except UnicodeDecodeError:
        print(f"DIFF {p}: binary, {len(remote_bytes)} -> {len(local)} bytes")
