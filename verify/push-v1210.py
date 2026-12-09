#!/usr/bin/env python3
"""v1.2.10 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。图标文件 500 多张，并行传 blob；
与远端 sha 相同的跳过；远端有、本地已删的图标文件以 sha=None 删掉。
用法：python3 verify/push-v1210.py"""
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
    # 贵重物品和剧情道具组排除（数据层）
    "scripts/gen-item-details.mjs",
    "scripts/resolve-item-icons.mjs",
    "src/data/seed/item-details.json",
    # 道具图鉴：四组（去“贵重物品和剧情道具”chip）
    "src/tabs/dex.ts",
    "src/lib/pokeapi.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v1210.mjs",
    "verify/push-v1210.py",
    "verify/release-v1210.py",
    "verify/check-apk-v1210.py",
]
# 图标：public/icons/items/ 下全部现存文件（已删的不在其中，另见删除逻辑）
FILES += sorted(f"public/icons/items/{p.name}" for p in (PROJECT / "public/icons/items").glob("*.png"))

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.10：道具图鉴删贵重物品和剧情道具组\n\n"
    "- 道具图鉴删了“贵重物品和剧情道具”组：金珠、珍珠、星星碎片、彗星碎片这\n"
    "些卖钱的和剧情里用的道具共 1073 条不再收进图鉴；道具总数 1624→551（携\n"
    "带 199、进化 179、树果 68、恢复药品 105），宝冠军可带仍是 173\n"
    "- 图标跟着清掉：public/icons/items/ 里 1073 条已删道具的图一起删了，剩\n"
    "555 张（551 条道具 + 计算器/常用资料用的 poke-ball、x-attack、x-speed、\n"
    "x-sp-atk）；图标来源与回落规则不变（Serebii 40×40 优先、PokeAPI 30px\n"
    "回落、失败藏掉），显示保持平滑渲染\n"
    "- 性能不变：种子懒加载、首屏 30 条、“显示更多”+30、搜索 180ms 防抖、图\n"
    "标 lazy、不进 SW 全量预取\n"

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

    entries = []
    if os.environ.get("PUSH_V1210_REUSE_BLOBS") == "1":
        # 上一轮 blob 已全部传完（卡在建 tree 的 502）：PNG 内容自下载后没变过，
        # blob sha 就是 git hash-object 的值，直接引用；文本文件可能在两轮之间
        # 又改过（本脚本自身），照常重传，便宜又稳妥。
        print("REUSE_BLOBS=1: reusing uploaded PNG blobs, re-uploading text files")
        entries = [
            {"path": p, "mode": "100644", "type": "blob", "sha": local_shas[p]}
            for p in todo
            if p.endswith(".png")
        ]
        todo = [p for p in todo if not p.endswith(".png")]
    if todo or not entries:
        # 非 REUSE 模式、或 REUSE 模式下剩余的文本文件：正常上传。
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
                if done % 400 == 0:
                    print(f"  uploaded {done}/{len(todo)}")
        print(f"uploaded {done} blobs")

    # 远端有、本地已删的图标文件：以 sha=None 的 tree 条目删掉（GitHub Trees API
    # 约定）。主要是上一版 1073 条贵重物品/剧情道具的图标。
    remote_icons = {p for p in remote_shas if p.startswith("public/icons/items/")}
    local_icons = {p for p in FILES if p.startswith("public/icons/items/")}
    deleted_icons = sorted(remote_icons - local_icons)
    for p in deleted_icons:
        entries.append({"path": p, "mode": "100644", "type": "blob", "sha": None})
    print(f"deleting {len(deleted_icons)} stale remote icons")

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
        {"message": COMMIT_MSG, "tree": new_tree["sha"], "parents": [base_sha]}, 201,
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
