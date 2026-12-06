#!/usr/bin/env python3
"""v1.2.2 手术式推送（开发工具，不随 App 发布）：
在最新远程 main 基础上只推 v1.2.2 改动：
弹层打开自动进视野（visualViewport 跟随键盘）+ 灰白球清晰版（320×320
重画）、版本升 1.2.2 / versionCode 27。
绝不推 keystore 相关文件，不动 package.json；scenario-v118.mjs 的本地
测试 key 改动不推（只在本地）。
先跑 scenario-v122（390/360）+ 旧场景 v115/v115-patch/v116/v117/v118/v120/v121
全过再跑本脚本。
用法：python3 verify/push-v122.py"""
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
    "src/tabs/calculator.ts",
    "src/tabs/teams.ts",
    "public/icons/poke-ball-grey.png",
    "verify/scenario-v122.mjs",
    "verify/push-v122.py",
    "verify/release-v122.py",
    "verify/check-apk-v122.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.2：弹层打开自动进视野 + 灰白球清晰版 + 队伍页不卡\n\n"
    "1.2.2 / versionCode 27（更新日志 3 条）。\n"
    "1. 弹层打开自动进视野（v1.2.1 用户实拍反馈）：iOS 键盘弹起时 visual\n"
    "   viewport 缩小，但 fixed 弹层按 layout viewport 定位，底部被键盘盖\n"
    "   住、得自己往下翻。openPickerSheet 里跟随 visualViewport 定位弹层\n"
    "   （resize/scroll 同步 top/height，弹层 maxHeight 也按可见高度设死），\n"
    "   让它始终贴在可见区域底部（键盘上方）；键盘收起自动回全屏；无键盘\n"
    "   时等同于 inset: 0，桌面端无影响；关闭弹层时解绑监听。全部计算器\n"
    "   面板 + 单个选择器共用 openPickerSheet，共用这一处。\n"
    "2. 空槽位灰白球换清晰版：public/icons/poke-ball-grey.png 从 1.2.1\n"
    "   那张 160×160 截图抠图放大（糊的根因）换成 320×320 重画版（顶部灰\n"
    "   101、底部 240、按钮 101、四角透明，4 倍超采样抗锯齿）；HD_BALL_URL\n"
    "   指向它，三处空槽位都显示这张，无白框；球图鉴里的精灵球保持朱紫\n"
    "   红白不动。\n"
    "3. 队伍配置页不卡（v1.2.1 用户 16:13 实拍反馈：队员图出不来、翻页卡）：\n"
    "   根因有二——(a) SW 从不缓存 Pikalytics 立绘，每次都走网络；(b) 打字\n"
    "   搜索每敲一下都立即重建 30 张卡 × 180 张图，图片下载反复从头开始。\n"
    "   修法：SW 把 cdn.pikalytics.com 立绘也 cache-first（no-cors 透传原\n"
    "   请求、opaque 响应直接缓存；注意 SW 内 cors 重拉 Pikalytics 会抛错\n"
    "   返回 504、图全灭，勿改回 cors）；队伍搜索加 200ms 防抖，打字只在\n"
    "   停手时重建一次。实测：搜索重建 4→1 次、过滤后首屏图约 1 秒出齐；\n"
    "   SW 缓存 24 张立绘；滚动 0 失败、0% 掉帧。队员名 9px 与队名 14px 不动。\n"
    "回归：scenario-v122（390/360 全过、0 console 报错；mock\n"
    "visualViewport 模拟键盘：可见高度 844→500 时弹层底边贴在 500 键盘\n"
    "线、检索 421–465 在键盘线上方；收起恢复 844；关闭解绑监听；灰白球\n"
    "naturalWidth 320；搜索防抖 1 次重建；SW 缓存立绘；滚动 0 失败）+\n"
    "旧场景 v115/v115-patch/v116/v117/v118/v120/v121（390/360 全过、\n"
    "0 console 报错；v118 本地测试 key 随版本号改成 1.2.2，仅本地、未推）。\n"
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
