#!/usr/bin/env python3
"""核对 v1.3.2 候选文件与远端 main 的差异（只读，不推送）。"""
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
    "src/lib/types.ts",
    "src/lib/premium.ts",
    "src/tabs/teams.ts",
    "src/tabs/teams.css",
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    "verify/scenario-v132.mjs",
    "verify/diff-v132.py",
    "verify/push-v132.py",
    "verify/release-v132.py",
    "verify/check-apk-v132.py",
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
        rtext = remote_bytes.decode("utf-8").splitlines()
        ltext = local.decode("utf-8").splitlines()
        diff = list(difflib.unified_diff(rtext, ltext, fromfile=f"remote:{p}", tofile=f"local:{p}", lineterm=""))
        print(f"DIFF {p}: {len(diff)} diff lines")
        for line in diff[:60]:
            print("   ", line[:200])
        if len(diff) > 60:
            print(f"    ... and {len(diff) - 60} more")
    except UnicodeDecodeError:
        print(f"DIFF {p}: binary, {len(remote_bytes)} -> {len(local)} bytes")
