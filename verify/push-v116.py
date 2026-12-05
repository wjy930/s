#!/usr/bin/env python3
"""v1.1.6 手术式推送（开发工具，不随 App 发布）：
在 f6ecbfe5（v1.1.5 补丁版）基础上只推 v1.1.6 改动：
胜率榜排序+徽标、顶栏去阴影、超极巨化改名、闪光按钮纯图标、性别徽章 SVG、
版本升 1.1.6 / versionCode 20。绝不推 keystore 相关文件。
先跑 verify/diff-v116.py 确认每个文件都只有有意改动，再跑本脚本。
用法：python3 verify/push-v116.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    "src/tabs/teams.ts",
    "src/lib/pokeapi.ts",
    "src/tabs/dex.ts",
    "src/tabs/dex.css",
    "src/styles.css",
    "src/config.ts",
    "android/app/build.gradle",
    "public/sw.js",
    "src/lib/changelog.ts",
    "verify/scenario-v116.mjs",
    "verify/diff-v116.py",
    "verify/push-v116.py",
    "verify/release-v116.py",
    "verify/check-apk-v116.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.1.6：胜率榜按胜率排 + 顶栏去阴影 + 超极巨化改名 + 闪光纯图标 + 性别徽章 SVG\n\n"
    "1.1.6 / versionCode 20（更新日志 5 条）。\n"
    "1. 胜率榜排序修好：打开胜率榜默认按胜率降序（66% 第一、40% 最后）；\n"
    "   “当前胜率第一”徽标只贴给真正的胜率冠军（按胜率算出，不再认种子\n"
    "   rank——MetaPulse 的 rank 是站内顺序，40% 胜率的队伍也会是 rank 1）；\n"
    "   切到按对局/玩家在用排序时不再乱贴徽标；胜率榜上显示的名次改为\n"
    "   当前排序下的位置。\n"
    "2. 顶栏选中格去掉阴影：红底白字本身已足够区分，阴影是顶栏发虚的\n"
    "   最后嫌疑（v1.1.5 已缩到 0 1px 2px，真机仍糊）；--brand-glow 停用。\n"
    "   线上已核对是补丁版 CSS，用户看到的虚影是旧版缓存；这次版本号\n"
    "   更新（SW CACHE_VERSION v1.1.6）会强制刷新缓存。\n"
    "3. 超极巨形态改名：按官方大陆中文名改成“超极巨化”（如高调的样子\n"
    "   （超极巨化）），形态切换按钮与种族值标题同步改。\n"
    "4. 闪光按钮改成纯图标：去掉“闪光”两个字，双星图案 15px → 22px。\n"
    "5. 性别徽章改成矢量图案：♂/♀ 用内联 SVG 画，不再被圆圈裁切。\n"
    "回归：scenario-v116 + v115 + v115-patch，390/360 全过、0 console 报错；\n"
    "性能：不节流滚动队伍 1.3%、使用率 0%、图鉴 0%（v1.1.2 基线水平）。\n"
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
    print("files to push:", len(FILES))

    # 安全检查：绝不推 keystore 相关文件。
    for p in FILES:
        assert "keystore" not in p.lower() and "release.keystore" not in p, p
        assert p not in ("verify/keystore-base64.txt", "verify/keystore-secrets.txt"), p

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
    print("blobs created:", len(entries))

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
