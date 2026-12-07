#!/usr/bin/env python3
"""v1.2.7 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。用法：python3 verify/push-v127.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    # Z 招式筛选 + toSlug 双横线修（新）
    "src/lib/pokeapi.ts",
    "src/tabs/dex.ts",
    "src/lib/names.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v127.mjs",
    "verify/push-v127.py",
    "verify/release-v127.py",
    "verify/check-apk-v127.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.7：招式图鉴加 Z 招式筛选，修 Z 招式详情打不开\n\n"
    "- 招式图鉴多了「Z招式」筛选：点一下只看 Z 招式，再点一下恢复全部，"
    "可以和属性、类别筛选和搜索一起用；Z 招式以核对过的 53 条白名单为准"
    "（18 个属性 Z 招式各分物理/特殊两条 + 17 个专属 Z 招式），pp==1 不"
    "能当判定条件（复生祈祷、写生、挣扎也是 pp=1 但不是 Z 招式）\n"
    "- 究极巨龙震天地特殊版点不开修了：toSlug 的 [^a-z0-9]+ 会把 '--' 压成"
    " '-'，种子 key（双横线）查不到、PokeAPI 单横线版也 404；现在横线原"
    "样保留，只换非字母数字且非横线的字符段；同类修 names.ts 的 "
    "slugifyEnglish；英文名显示去掉双空格（Devastating Drake Special）\n"
    "- 招式详情加载失败时自动再试一次（等 800ms），一次网络抖动不再直接"
    "报加载失败\n"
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
