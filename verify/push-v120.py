#!/usr/bin/env python3
"""v1.2.0 手术式推送（开发工具，不随 App 发布）：
在最新远程 main 基础上只推 v1.2.0 改动：
我的配队重做（搬进计算器队伍编辑、灰条只留图、空槽位收紧）、计算器改成
格子+弹层、导入队伍/玩家上传队伍补图、队名小字、灰条加深、高清球、
联防表去「最怕」、队伍页返回定位修复 + 返回去重渲染、版本升 1.2.0 / versionCode 25。
绝不推 keystore 相关文件，不动 package.json。
先跑 scenario-v120（390/360）+ 旧场景 v115/v115-patch/v116/v117/v118 全过再跑本脚本。
用法：python3 verify/push-v120.py"""
import base64
import glob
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
    "src/styles.css",
    "src/tabs/teams.css",
    "src/tabs/calculator.ts",
    "src/tabs/calculator.css",
    "src/tabs/my-teams.ts",
    "src/tabs/my-teams.css",
    "src/lib/team-sprites.ts",
    "src/lib/api.ts",
    "src/lib/my-teams.ts",
    "src/tabs/upload.ts",
    "src/tabs/teams.ts",
    "src/lib/nav-handoff.ts",
    "src/lib/pokeapi.ts",
    "public/icons/poke-ball-sv.png",
    "verify/scenario-v120.mjs",
    "verify/scenario-v120-repro.mjs",
    "verify/scenario-v120-whitebox.mjs",
    "verify/scenario-v120-nav.mjs",
    "verify/scenario-v120-scroll.mjs",
    "verify/scenario-v120-scroll-warm.mjs",
    "verify/scenario-v118fix.mjs",
    "verify/push-v120.py",
    "verify/release-v120.py",
    "verify/check-apk-v120.py",
]
# 38 只高清球（Bulbapedia 官方包包图 SV 160 / LA 128，全部 RGBA 透明）
FILES += sorted(p[len(PROJECT) + 1:] for p in glob.glob(f"{PROJECT}/public/balls/*.png"))

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.0：我的配队与计算器重做 + 导入队伍补图 + 返回定位修复\n\n"
    "1.2.0 / versionCode 25（更新日志 8 条）。\n"
    "1. 「我的配队」搬进计算器“队伍编辑”：列表照队伍配置页的样子，白卡片 +\n"
    "   灰条（#ececef）里只显示六只宝可梦图，条下是队名小字（12px）+「· 双打 ·\n"
    "   6 只」+ 右侧复制/删除灰图标（不压图）；空槽位收成一行虚线行（6 只小球 +\n"
    "   “空槽位”）；队伍配置页入口去掉，顶栏不加页签。\n"
    "2. 计算器改成点格子选宝可梦：伤害（2 格）、盲点（6 格）、队伍编辑（6 格）\n"
    "   都是一行格子，点格子在弹层里搜索填表（字段、特性、道具、招式、覆盖/联防\n"
    "   都在弹层里）；不再每个格子一个红色「载入」按钮、不再每格重复提示；\n"
    "   能力值/速度线/数据对比单个选择器头部仍保留名字。\n"
    "3. 导入的队伍现在显示成员图了：队伍码导入、Showdown 粘贴导入（含单体超\n"
    "   级进化 -Mega 与 -Gmax 解析）、玩家上传的队伍，主列表和配队里都有图\n"
    "   （立绘链 3D→官方原画→像素兜底，渲染时补图，已存无图队伍同样显示）。\n"
    "4. 队伍配置页队名改小字（13px/600/1.4），不再占卡片一大半；队员 chip\n"
    "   三处统一只显示图，不显示名字和形态文字。\n"
    "5. 队员灰条加深到 #ececef（队伍页/我的配队/计算器统一），一眼能看出是\n"
    "   灰条；精灵球图鉴 38 只全换官方高清包包图（SV 160/LA 128）；空槽位与\n"
    "   未选格子用朱紫官方红白球（public/icons/poke-ball-sv.png）。\n"
    "6. 联防弱点列表不再显示“最怕：xxx”，只留属性和倍率（2 列）；顶部\n"
    "   “最高 ×4！”提示行保留；属性徽标复用 typePillHtml。\n"
    "7. 修了队伍页返回定位：点队员进图鉴再回来，精确恢复跳走时的 scrollY\n"
    "   （等 scrollHeight 稳定后再定位，替代原来单次 rAF + 居中）；屏外卡片\n"
    "   contain-intrinsic-size 估算 200px→300px（实测收起态约 300px）。\n"
    "8. 连续点返回不卡了：回列表时先消费回跳、展开分页再一次渲染，之前是\n"
    "   render 后再 renderListOnly、同一批卡片建两遍（6× 节流下返回长任务\n"
    "   总量 501→283ms、最大 275→127ms，往返 1621/1401/1451→1217/1106/1104ms）。\n"
    "回归：scenario-v120（390/360 全过、0 console 报错）+ 旧场景 v115/\n"
    "v115-patch/v116/v117/v118（390/360 全过、0 console 报错）。\n"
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
