#!/usr/bin/env python3
"""v1.2.3 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。用法：python3 verify/push-v123.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    # 官方配信（新）
    "src/data/seed/distributions.json",
    "src/lib/distributions.ts",
    # 图鉴图片韧性 + 全量预取（新）
    "src/lib/dex-images.ts",
    "src/lib/dex-prefetch.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 配信页 + 图鉴改动
    "src/more.ts",
    "src/main.ts",
    "src/styles.css",
    "src/tabs/dex.ts",
    "src/tabs/dex.css",
    # 回归场景 + 本推送脚本
    "verify/scenario-v123.mjs",
    "verify/scenario-v123-dex.mjs",
    "verify/push-v123.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.3：官方配信表 + 图鉴图片韧性与全量原画预取\n\n"
    "- 「更多」新增「官方配信」：朱/紫、传说 Z-A、宝可梦 Champions、Pokémon HOME、"
    "Pokémon GO、剑/盾的官方配信整理成一张表，每条有活动名、领取方式、开始和"
    "结束日期；已过期的显示灰色、还能领的显示黑色，按游戏分组、每组内按开始"
    "日期最新在前（50 条，30 进行中 · 20 已结束，2026-12-06）\n"
    "- 图鉴网格图片间歇性加载不出来：失败自动重试（原画 2 次带退避、像素 1 次）、"
    "滚回视野重新触发加载、再不行回落像素图、最后「暂无图片」占位，绝不留空白格；"
    "网格与详情共用同一套回落链（src/lib/dex-images.ts）\n"
    "- 全量原画预取：进图鉴页后后台渐进式缓存全部 1025 只官方原画进 SW 图片缓存"
    "（并发 4、空闲时跑、在线且非省流量才做、已缓存不重复拉、断点续跑），"
    "缓存完后任意世代的图都从本地出、断网也能看；图鉴页角落显示「图鉴缓存 x/1025」；"
    "SW 图片缓存上限提到 3000 条、精灵图请求加 30s 超时与进行中去重"
)


def main() -> int:
    status, ref = call("GET", f"/repos/{REPO}/git/refs/heads/main")
    assert status == 200, f"ref lookup failed: {status} {ref}"
    base_sha = ref["object"]["sha"]
    print("base main:", base_sha)
    status, commit = call("GET", f"/repos/{REPO}/git/commits/{base_sha}")
    assert status == 200, f"commit lookup failed: {status} {commit}"
    base_tree = commit["tree"]["sha"]
    print("base tree:", base_tree)

    entries = []
    for path in FILES:
        with open(f"{PROJECT}/{path}", "rb") as f:
            content = base64.b64encode(f.read()).decode()
        status, blob = call(
            "POST", f"/repos/{REPO}/git/blobs",
            {"content": content, "encoding": "base64"},
        )
        assert status == 201, f"blob failed for {path}: {status} {blob}"
        entries.append({"path": path, "mode": "100644", "type": "blob", "sha": blob["sha"]})
        print(f"  blob {path}: {blob['sha'][:12]}")

    status, tree = call(
        "POST", f"/repos/{REPO}/git/trees",
        {"base_tree": base_tree, "tree": entries},
    )
    assert status == 201, f"tree failed: {status} {tree}"
    print("new tree:", tree["sha"])

    status, new_commit = call(
        "POST", f"/repos/{REPO}/git/commits",
        {"message": COMMIT_MSG, "tree": tree["sha"], "parents": [base_sha]},
    )
    assert status == 201, f"commit failed: {status} {new_commit}"
    print("new commit:", new_commit["sha"])

    status, updated = call(
        "PATCH", f"/repos/{REPO}/git/refs/heads/main",
        {"sha": new_commit["sha"]},
    )
    assert status == 200, f"ref update failed: {status} {updated}"
    print("main updated to:", new_commit["sha"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
