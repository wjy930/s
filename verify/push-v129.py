#!/usr/bin/env python3
"""v1.2.9 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。图标文件 1600 多张，并行传 blob；
与远端 sha 相同的跳过。用法：python3 verify/push-v129.py"""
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
    # 招式学习组 + 掉落材料组排除（数据层）
    "scripts/gen-item-details.mjs",
    "scripts/resolve-item-icons.mjs",
    "src/data/seed/item-details.json",
    # 道具图鉴：五组 + 分页 30 + 搜索防抖 + 相对路径图标
    "src/tabs/dex.ts",
    "src/tabs/dex.css",
    "src/lib/pokeapi.ts",
    # 图标平滑渲染
    "src/tabs/calculator.css",
    "src/tabs/reference.css",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v129.mjs",
    "verify/push-v129.py",
    "verify/release-v129.py",
    "verify/check-apk-v129.py",
]
# 图标全量打包：public/icons/items/ 下全部文件
FILES += sorted(f"public/icons/items/{p.name}" for p in (PROJECT / "public/icons/items").glob("*.png"))

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.9：道具图鉴删招式学习组与掉落材料，图标换 40px 本地打包\n\n"
    "- 道具图鉴删了“招式学习”组：TM/HM/TR 共 338 条不再收进图鉴（招式图鉴本身\n"
    "不受影响）；朱紫里打完宝可梦掉的做学习器用的材料（tm-materials）也一起\n"
    "删了，共 222 条；道具总数 2184→1624（携带 199、进化 179、树果 68、恢复\n"
    "药品 105、贵重物品和剧情道具 1073），宝冠军可带仍是 173\n"
    "- 道具图标换 Serebii 40×40（slug 去连字符，如 focussash.png），逐个核实\n"
    "200 且尺寸 40×40 才收（619 张）；Serebii 没有或尺寸不对的回落 PokeAPI\n"
    "30px（1006 张），0 缺失；全部 1625 张打进 public/icons/items/，不再现\n"
    "用现拉；itemSpriteUrl 改相对路径（Vite base './'，绝对路径在 GitHub\n"
    "Pages 子路径 /s/ 下会 404）；图标改平滑渲染，不再 pixelated\n"
    "- 性能：item-details.json 只在点进“道具”分类时才 fetch；首屏只渲染 30\n"
    "条，“显示更多”每次加 30 条；搜索防抖 180ms；图标不进 SW 全量预取\n"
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
    if os.environ.get("PUSH_V129_REUSE_BLOBS") == "1":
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
