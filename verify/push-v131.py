#!/usr/bin/env python3
"""v1.3.1 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree；与远端 sha 相同的跳过。
用法：python3 verify/push-v131.py"""
import base64
import os
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = Path("/home/hatch/workspace/pokemon-champions-app")

FILES = [
    # 对齐修复：等级标签缩短 + 两列字段格 flex 兜底
    "src/tabs/calculator.ts",
    "src/tabs/calculator.css",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v131.mjs",
    "verify/diff-v131.py",
    "verify/push-v131.py",
    "verify/release-v131.py",
    "verify/check-apk-v131.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.3.1：修伤害计算等级下拉对不齐\n\n"
    "- 伤害计算面板里“攻击方攻击 / 特攻等级”标签换了两行、右边“防守方\n"
    "  防御 / 特防等级”只有一行，两边的 +0 下拉上下错开；标签改短成\n"
    "  “攻击方等级”“防守方等级”（下面的小字本来就写清了物特自动对应）\n"
    "- 兜底：计算器里所有两列并排的字段格（伤害选项 .calc-sides、编辑\n"
    "  器性格/特性 .calc-fields-2col）改纵向 flex、标签占满剩余高度，\n"
    "  同一行两格的控件永远底对齐，以后标签再换行也不会顶错位；其余\n"
    "  两列结构（能力点步进网格、招式网格、联防槽位）已排查，无同类问题\n"
    "- 只修对齐：文案含义、计算逻辑、其他样式一律不动；jsdom 24 项检查全过\n\n"
)

def git_hashes(paths):
    """批量算本地 git blob sha（与远端 tree 里的 sha 同算法）。"""
    out = {}
    for i in range(0, len(paths), 200):
        chunk = paths[i : i + 200]
        res = subprocess.run(
            ["git", "-C", str(PROJECT), "hash-object", "--", *chunk],
            capture_output=True, text=True, check=True,
        )
        for path, sha in zip(chunk, res.stdout.split()):
            out[path] = sha
    return out


def main() -> int:
    status, ref = call("GET", f"/repos/{REPO}/git/refs/heads/main")
    assert status == 200, f"ref lookup failed: {status} {ref}"
    base_sha = ref["object"]["sha"]
    print("base main:", base_sha)
    status, commit = call("GET", f"/repos/{REPO}/git/commits/{base_sha}")
    assert status == 200, f"commit lookup failed: {status} {commit}"
    base_tree = commit["tree"]["sha"]

    status, tree = call("GET", f"/repos/{REPO}/git/trees/{base_sha}?recursive=1")
    assert status == 200, f"tree lookup failed: {status} {tree}"
    if tree.get("truncated"):
        print("WARNING: remote tree truncated, falling back to uploading all files")
        remote_shas = {}
    else:
        remote_shas = {t["path"]: t["sha"] for t in tree.get("tree", []) if t["type"] == "blob"}
    print(f"remote tree blobs: {len(remote_shas)}")

    local_shas = git_hashes(FILES)
    todo = [p for p in FILES if remote_shas.get(p) != local_shas[p]]
    print(f"files to upload: {len(todo)} / {len(FILES)} (skipped unchanged: {len(FILES) - len(todo)})")
    for p in todo:
        print("  +", p)

    entries = []
    if todo:
        def upload(path):
            with open(PROJECT / path, "rb") as f:
                content = base64.b64encode(f.read()).decode()
            last = None
            for attempt in range(4):
                status, blob = call(
                    "POST", f"/repos/{REPO}/git/blobs",
                    {"content": content, "encoding": "base64"},
                )
                if status == 201:
                    return path, blob["sha"]
                last = (status, blob)
                # 502/429/5xx 是 GitHub 瞬时错误，退避重试；4xx 直接失败。
                if status < 500 and status != 429:
                    break
                time.sleep(2 * (attempt + 1))
            raise AssertionError(f"blob failed for {path} after retries: {last}")

        done = 0
        with ThreadPoolExecutor(max_workers=10) as ex:
            for path, sha in ex.map(upload, todo):
                entries.append({"path": path, "mode": "100644", "type": "blob", "sha": sha})
                done += 1
        print(f"uploaded {done} blobs")

    def call_retry(label, method, path, body, ok_status):
        last = None
        for attempt in range(4):
            status, result = call(method, path, body)
            if status == ok_status:
                return result
            last = (status, result)
            if status < 500 and status != 429:
                break
            print(f"  {label} retry {attempt + 1}: {status}, waiting…")
            time.sleep(5 * (attempt + 1))
        raise AssertionError(f"{label} failed: {last}")

    new_tree = call_retry(
        "tree", "POST", f"/repos/{REPO}/git/trees",
        {"base_tree": base_tree, "tree": entries}, 201,
    )
    print("new tree:", new_tree["sha"])

    new_commit = call_retry(
        "commit", "POST", f"/repos/{REPO}/git/commits",
        {
            "message": COMMIT_MSG,
            "tree": new_tree["sha"],
            "parents": [base_sha],
            "author": {"name": "望江鸢", "email": "wcwt20080930@qq.com"},
            "committer": {"name": "望江鸢", "email": "wcwt20080930@qq.com"},
        },
        201,
    )
    print("new commit:", new_commit["sha"])

    updated = call_retry(
        "ref update", "PATCH", f"/repos/{REPO}/git/refs/heads/main",
        {"sha": new_commit["sha"]}, 200,
    )
    print("main updated to:", new_commit["sha"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
