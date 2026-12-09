#!/usr/bin/env python3
"""v1.3.1 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree；与远端 sha 相同的跳过。
用法：python3 verify/push-v132.py"""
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
    # 赛事入口 + 配队页逻辑/性能优化
    "src/lib/types.ts",
    "src/lib/premium.ts",
    "src/tabs/teams.ts",
    "src/tabs/teams.css",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v132.mjs",
    "verify/diff-v132.py",
    "verify/push-v132.py",
    "verify/release-v132.py",
    "verify/check-apk-v132.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.3.2：队伍配置页加赛事入口 + 配队页逻辑与性能优化\n\n"
    "- 队伍配置页顶上加“队伍 / 赛事”分段切换：主列表只留带完整能力点\n"
    "  的队伍，poch.ms 与 Pikalytics 的无能力点赛事队只在赛事里看；\n"
    "  赛事视图按“无能力点的赛事来源队”口径收（TOURNAMENT_SOURCES 表，\n"
    "  以后再有同类来源不用改结构），子筛选 全部 / 赛事 / 天梯，可按\n"
    "  宝可梦/赛事名/选手搜、按名次/评分排；主列表来源筛选去掉\n"
    "  “天梯·赛事”，精品池与每日推荐同样排除赛事来源队\n"
    "- 计数口径改对：顶部赛制计数只按当前视图 + 赛制算，与搜索/来源筛\n"
    "  选无关；筛空时空状态写清是哪层筛空的；来源明细行保持全量口径\n"
    "- 筛选状态：同一时间一个来源、一个推荐生效，点已选中的项取消回\n"
    "  全部；搜索只在当前视图 + 当前筛选结果里筛；筛选/搜索/排序/收\n"
    "  藏只更新列表区，工具栏与搜索框不重建（jsdom 已核节点同一性）\n"
    "- jsdom 真实种子 61 项 + mock pikalytics 65 项全过；npm run build 通过\n\n"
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
