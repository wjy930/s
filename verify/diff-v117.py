#!/usr/bin/env python3
"""v1.1.7 推送前比对（开发工具）：逐文件比对本地与远程 main（3ab0b4b4），
只打印 diff 摘要，确认每个文件都只有 v1.1.7 的有意改动才推。
用法：python3 verify/diff-v116.py"""
import base64
import difflib
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    "src/styles.css",
    "src/config.ts",
    "android/app/build.gradle",
    "public/sw.js",
    "src/lib/changelog.ts",
    "scripts/flavor-translations.json",
    "scripts/gen-move-details.mjs",
    "src/data/seed/move-details.json",
    "verify/scenario-v117.mjs",
    "verify/diff-v117.py",
    "verify/push-v117.py",
    "verify/release-v117.py",
    "verify/check-apk-v117.py",
]


def main() -> int:
    status, ref = call("GET", f"/repos/{REPO}/git/refs/heads/main")
    assert status == 200, f"ref lookup failed: {status}"
    base_sha = ref["object"]["sha"]
    print("base main:", base_sha)
    status, commit = call("GET", f"/repos/{REPO}/git/commits/{base_sha}")
    assert status == 200
    base_tree = commit["tree"]["sha"]
    status, tree = call("GET", f"/repos/{REPO}/git/trees/{base_tree}?recursive=1")
    assert status == 200, f"tree lookup failed: {status}"
    remote = {t["path"]: t["sha"] for t in tree["tree"] if t["type"] == "blob"}

    for path in FILES:
        assert "keystore" not in path.lower(), path
        with open(f"{PROJECT}/{path}", "rb") as f:
            local = f.read()
        if path not in remote:
            print(f"NEW     {path} ({len(local)} bytes)")
            continue
        status, blob = call("GET", f"/repos/{REPO}/git/blobs/{remote[path]}")
        assert status == 200, f"blob lookup failed for {path}: {status}"
        remote_bytes = base64.b64decode(blob["content"])
        if remote_bytes == local:
            print(f"SAME    {path}")
            continue
        try:
            r_lines = remote_bytes.decode().splitlines()
            l_lines = local.decode().splitlines()
        except UnicodeDecodeError:
            print(f"BIN-DIFF {path} (binary, {len(remote_bytes)} -> {len(local)} bytes)")
            continue
        diff = list(difflib.unified_diff(r_lines, l_lines, lineterm="", n=1))
        adds = sum(1 for d in diff if d.startswith("+") and not d.startswith("+++"))
        dels = sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))
        print(f"DIFF    {path} (+{adds}/-{dels})")
        for d in diff:
            if d.startswith(("+++", "---", "@@")):
                continue
            print(f"    {d[:160]}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
