#!/usr/bin/env python3
"""v1.1.7 手术式推送（开发工具，不随 App 发布）：
在 3ab0b4b4（v1.1.6）基础上只推 v1.1.7 改动：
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

COMMIT_MSG = (
    "宝冠军绘卷 v1.1.7：招式各版本介绍汉化 + 顶栏去阴影字号取整\n\n"
    "1.1.7 / versionCode 21（更新日志 2 条）。\n"
    "1. 招式各版本介绍汉化：第六世代及以前版本组无官方中文版，PokeAPI\n"
    "   只有英文——2180 句唯一英文 flavor 全翻成中文（621 个招式、2647\n"
    "   条记录），各版本介绍零英文残留；翻译表 scripts/flavor-translations.json\n"
    "   进仓库，gen-move-details.mjs 生成时查表替换（lang 置 zh），下次\n"
    "   自动同步重跑同样生效；changelog 注明中文为翻译、非官方文本。\n"
    "2. 顶栏发虚根因修好（1.1.6 真机仍虚）：删 .topnav 容器阴影\n"
    "   （--shadow-card 12px 模糊半径的软光晕）；字号改固定整数 11px\n"
    "   （390px 下 clamp 算出 10.92px 亚像素渲染发虚），≤380px 窄屏\n"
    "   取整数 10px（防 360px 小米四字标签裁字回归）；gap 2px→0，\n"
    "   390px 列宽 58px、360px 列宽 53px 全部落整。\n"
    "回归：scenario-v117 + v116 + v115 + v115-patch，390/360 全过、0 console 报错；\n"
    "性能：不节流滚动队伍/使用率/图鉴 0%/0%/0%，6 倍节流 0.7%/5%/0%，不比 1.1.6 差。\n"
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
