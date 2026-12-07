#!/usr/bin/env python3
"""v1.2.6 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。用法：python3 verify/push-v126.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    # 图鉴详情三修（新）
    "src/lib/pokeapi.ts",
    "src/tabs/dex.ts",
    "src/lib/names.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v126.mjs",
    "verify/scenario-v126-timing.mjs",
    "verify/push-v126.py",
    "verify/release-v126.py",
    "verify/check-apk-v126.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.6：修图鉴详情三处问题\n\n"
    "- 米立龙点不开修了：三种形态是同一物种下的三个宝可梦条目，不是三个独立物种，"
    "详情改走基础物种 + 形态选择；同类（洛托姆/代欧奇希斯/骑拉帝纳/花叶蒂-永恒/"
    "鬃岩狼人/颤弦蝾螈等形态是宝可梦条目、不是物种的）走 pokemon.species 通用回落，"
    "App 简写（indeedee-f、sirfetch-d 等）走静态映射；地区形态（阿罗拉/伽勒尔/洗翠/"
    "帕底亚）在 PokeAPI 里是基础物种的 variety，同样走回落，不受影响\n"
    "- 图鉴详情打开更快：物种 + 首选宝可梦条目并行拉，首形态一到就先渲染（图 + 基础信息），"
    "剩余形态随后补、只刷新形态行；建好的详情进磁盘缓存（pca:dex-detail-cache:v1），"
    "二次打开零请求直接出；冷详情首屏实测皮卡丘约 1046ms → 488ms\n"
    "- 重进宝可梦详情不再跳回上次的招式：每次打开都滚动归零、展开的招式/特性收起；"
    "图鉴网格本身的滚动恢复不受影响\n"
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
