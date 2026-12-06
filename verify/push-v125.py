#!/usr/bin/env python3
"""v1.2.5 手术式推送（开发工具，不随 App 发布）：只推本次改动的文件，
以最新远程 main 为 base_tree。用法：python3 verify/push-v125.py"""
import base64
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
PROJECT = "/home/hatch/workspace/pokemon-champions-app"

FILES = [
    # 作者的话弹窗改规则（新）
    "src/lib/author-message.ts",
    "src/more.ts",
    "src/main.ts",
    "src/styles.css",
    # 版本
    "src/config.ts",
    "src/lib/changelog.ts",
    "android/app/build.gradle",
    "public/sw.js",
    # 回归场景 + 推送/验证脚本
    "verify/scenario-v125.mjs",
    "verify/push-v125.py",
    "verify/release-v125.py",
    "verify/check-apk-v125.py",
]

COMMIT_MSG = (
    "宝冠军绘卷 v1.2.5：作者的话每次打开都弹 + 加“不再提醒”\n\n"
    "- “作者的话”改成每次打开 App 都弹（云端有文案就弹），不再只等文案改了才弹一次；"
    "弹窗里加“不再提醒”勾选，勾上再关掉后当前这条文案不再弹，作者改了新文案（哈希变了）"
    "会再弹一次；作者本机不弹、有浮层时顺延、离线不弹、无文案不弹的防护不变\n"
    "- 旧的“已看过哈希”机制下线（localStorage pca:author-message-seen-hash 不再读写），"
    "改按文案哈希存“不再提醒”（pca:author-message-muted-hash）\n"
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
