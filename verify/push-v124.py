#!/usr/bin/env python3
"""v1.2.4 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。用法：python3 verify/push-v124.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    # 配信表排序改规则（新）
    "src/lib/distributions.ts",
    "src/more.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 本推送脚本
    "verify/scenario-v124.mjs",
    "verify/push-v124.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.4：官方配信表排序改规则——进行中在前\n\n"
    "- 配信表每组内排序改成两级：先按状态分（进行中/即将开始在前、已结束在后），"
    "再在同状态内按开始日期倒序（最新的在前，开始日期未知的排最后）；"
    "覆盖全部 6 个游戏分组（朱/紫、传说 Z-A、宝可梦 Champions、Pokémon HOME、"
    "Pokémon GO、剑/盾）；灰/黑显示规则不变（过期灰色+「已结束」、有效黑色）\n"
    "- 用户实拍反馈：朱/紫组按开始日期倒序时，进行中的朱版/紫版手机壳"
    "（2025-02）被已结束的 2025-2026 配信压在下面，改后 7 条进行中全在前、"
    "5 条已结束全在后\n"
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
