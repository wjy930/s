#!/usr/bin/env python3
"""v1.3.0 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree；与远端 sha 相同的跳过。
用法：python3 verify/push-v130.py"""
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
    # 编辑器紧凑化 + 步进器/预设/填热门 + 闪光开关（共用选择器）
    "src/lib/points-presets.ts",
    "src/tabs/calculator.ts",
    "src/tabs/calculator.css",
    "src/tabs/my-teams.ts",
    # 数据对比柱形/雷达图（纯 SVG，无新依赖）
    "src/lib/compare-charts.ts",
    # 道具下拉：92 个宝冠军可带道具（去超级石）+ 属性增强 ×1.2
    "scripts/gen-champions-items.mjs",
    "src/lib/champions-items.ts",
    "src/data/seed/item-zh-override.json",
    # 投稿表单收紧（步进器/预设/折叠）
    "src/tabs/upload.ts",
    "src/tabs/upload.css",
    # 常用资料默认收起 + 大地膜
    "src/tabs/reference.ts",
    # 翻译审计：官方中文名统一 + 覆盖表 + 旧映射修复
    "src/lib/reference-data.ts",
    "src/lib/names.ts",
    "src/lib/pokeapi.ts",
    "src/tabs/dex.ts",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/entry-v130-editor.ts",
    "verify/scenario-v130.mjs",
    "verify/diff-v130.py",
    "verify/push-v130.py",
    "verify/release-v130.py",
    "verify/check-apk-v130.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.3.0：编辑器紧凑化 + 一键填热门 + 计算器排版重做\n\n"
    "- 队员编辑器改紧凑：招式两列、能力点数改 −/+ 步进器（单项 ≤32、合计 ≤66\n"
    "  封顶，手输超合计照旧提示）、性格/道具/特性收窄；六个常用分配一键套用\n"
    "  （满攻满速/满特攻满速/满血满攻/满血满防/满血满特防/满血满速，合计 66）\n"
    "- 一键填热门：按该宝可梦使用率最高的一套填满性格/道具/特性/招式/点数；\n"
    "  种子优先、会话缓存，没缓存只拉该宝可梦一条，第二次点不再发请求；没\n"
    "  数据的按钮置灰“暂无热门数据”，绝不编造；招式名连字符/空格归一比对\n"
    "  （U-turn 能填上，Fake Out 不在 App 习得表里故填不上，见汇报）\n"
    "- 闪光开关进共用选择器：复用图鉴双星按钮与 form.shinySprite 逻辑，无闪\n"
    "  光图的形态自动回落；只改显示，不进队伍数据\n"
    "- 伤害计算顶部重做：攻击方/防守方各一张卡片 + VS，空槽位小球 + “选择\n"
    "  宝可梦”；天气/倍率/等级/开关收进浅灰块两列排，倍率加 ×0.5/×1/×1.5/\n"
    "  ×2 快捷按钮；结果加品牌左沿、36px 数字；算式逻辑不动\n"
    "- 数据对比加柱形/雷达视图（表格默认，纯 SVG 手画，无新依赖）：柱形六\n"
    "  项成对横条 + 总和行，雷达六维两多边形 + 半透明填充；A 红 #e8382a、\n"
    "  B 深灰蓝 #64748b；切换只更新对比区\n"
    "- 能力值/速度线/数据对比选择器改卡片式；联防盲点拆灰条改六张“队伍成员\n"
    "  1–6”小卡片，点一张只展开那一只；投稿逐只填写加步进器/预设、六只默\n"
    "  认只展开第一只；各面板计算逻辑不动\n"
    "- 道具下拉从 17 项手写表换成宝冠军可带的 92 项（173 减 81 超级石，种子\n"
    "  champions=true 生成，带中/英/拼音搜索）；属性增强道具对应属性招式\n"
    "  ×1.2（木炭等 17 种），其余只记选择；原 17 项倍率不变；旧队伍的非\n"
    "  92 道具（如进化奇石）打开仍显示、改动后保存不丢\n"
    "- 等级下拉改名“攻击方攻击 / 特攻等级”“防守方防御 / 特防等级” + 小字\n"
    "  说明随招式物特自动对应；算式不动\n"
    "- 招式/道具筛选改重建选项（iOS 原生下拉不认 option.hidden，输“圣剑”\n"
    "  曾筛不动）；已选招式保留，清空恢复全部；弹层跟 visualViewport、焦\n"
    "  点输入框自动滚到键盘上方\n"
    "- 常用资料九个分区进门默认全部收起，只留标题行\n"
    "- 中文名按官方统一：讲究头带/眼镜/围巾、达人带、吃剩的东西、大地膜；\n"
    "  性格怕寂寞/马虎/温顺/自大/浮躁；招式鬼火/换挡/自爆/灭亡之歌/炼狱；\n"
    "  洛玫果/诅咒之符走覆盖表（不改种子），老用户本地旧映射启动时强制修回\n"
    "- 性能：填热门/步进器/预设只做局部更新；dist index JS 1,312,952 字节\n"
    "  （v1.2.10 为 1,291,000，+1.7%）；jsdom 80 项检查全过\n\n"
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
    for p in todo:
        print("  +", p)

    entries = []
    if todo:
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
        {
            "message": COMMIT_MSG,
            "tree": new_tree["sha"],
            "parents": [base_sha],
            "author": {"name": "望江鸢", "email": "wcwt20080930@qq.com"},
            "committer": {"name": "望江鸢", "email": "wcwt20080930@qq.com"},
        },
        201,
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
