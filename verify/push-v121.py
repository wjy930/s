#!/usr/bin/env python3
"""v1.2.1 手术式推送（开发工具，不随 App 发布）：
在最新远程 main 基础上只推 v1.2.1 改动：
空槽位灰白球（参考图抠出）、弹层检索默认在最上面（全部计算器面板 +
单个选择器）、队伍配置页队员名字恢复（9px）+ 队名 14px、版本升 1.2.1 /
versionCode 26。
绝不推 keystore 相关文件，不动 package.json。
先跑 scenario-v121（390/360）+ 旧场景 v115/v115-patch/v116/v117/v118/v120
全过再跑本脚本。
用法：python3 verify/push-v121.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    "src/config.ts",
    "android/app/build.gradle",
    "public/sw.js",
    "src/lib/changelog.ts",
    "src/lib/team-sprites.ts",
    "src/tabs/calculator.ts",
    "src/tabs/calculator.css",
    "src/tabs/teams.ts",
    "src/tabs/teams.css",
    "src/tabs/my-teams.ts",
    "public/icons/poke-ball-grey.png",
    "verify/scenario-v121.mjs",
    "verify/push-v121.py",
    "verify/release-v121.py",
    "verify/check-apk-v121.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.1：空槽位灰白球 + 弹层检索默认在最上面 + 队伍页名字恢复\n\n"
    "1.2.1 / versionCode 26（更新日志 3 条）。\n"
    "1. 空槽位红白球换灰白球：public/icons/poke-ball-grey.png 是从用户发的\n"
    "   灰白球特写直接抠出的原图（206×174 特写，四角漫水填充去底阈值 >225，\n"
    "   抠出 72×75 放大到 160×160；顶部灰 101、底部 240、按钮 103、四角透\n"
    "   明，与参考图抖音截图抠出的数值一致、同一只球），不是去色或重画；\n"
    "   HD_BALL_URL 指向它，三处空槽位（我的配队、计算器各面板、队伍列表\n"
    "   待填占位）都显示灰白球，无白框；球图鉴里的精灵球保持朱紫红白不动。\n"
    "2. 弹层检索默认在最上面：openPickerSheet 里检索输入框移到吸顶标题行\n"
    "   里面（标题行下方、其他表单项上方），弹层一打开检索就在视野内、不\n"
    "   用往下翻，键盘弹出时检索仍可见；覆盖计算器全部面板（伤害、能力值、\n"
    "   速度线、数据对比、联防、队伍编辑）+ 单个选择器（共用 createPicker）。\n"
    "3. 队伍配置页队员名字恢复（收回 13:25 只留图的决定、仅限队伍配置页）：\n"
    "   只显示名字、不显示形态文字，9px + 不折行，390 与 360 下实拍无重叠；\n"
    "   队名 13px→14px、字重 600、行高 1.4；我的配队与计算器仍只留图。\n"
    "回归：scenario-v121（390/360 全过、0 console 报错；新增速度线与数据\n"
    "对比弹层检索检查）+ 旧场景 v115/v115-patch/v116/v117/v118/v120\n"
    "（390/360 全过、0 console 报错）。\n"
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

    # 安全检查：绝不推 keystore 相关文件，不动 package.json。
    for p in FILES:
        assert "keystore" not in p.lower() and "release.keystore" not in p, p
        assert p not in ("verify/keystore-base64.txt", "verify/keystore-secrets.txt"), p
        assert p not in ("package.json", "package-lock.json"), p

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
