#!/usr/bin/env python3
"""v1.1.6 Release 创建（开发工具，不随 App 发布）：
新 tag v1.1.6，指向推送后的提交，正文取 src/lib/changelog.ts 的
v1.1.6 notes（5 条）。APK 由 android-apk.yml 在 Release published 时自动构建。
用法：python3 verify/release-v116.py <commit-sha>"""
import re
import sys

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call

REPO = "wjy930/s"
TAG = "v1.1.6"


def main() -> int:
    if len(sys.argv) < 2:
        print("usage: release-v116.py <commit-sha>")
        return 2
    new_sha = sys.argv[1]
    src = open(
        "/home/hatch/workspace/pokemon-champions-app/src/lib/changelog.ts", encoding="utf-8"
    ).read()
    m = re.search(r"version: '1\\.1\\.6',\\s*notes: \\[(.*?)\\],", src, re.S)
    assert m, "v1.1.6 notes not found"
    notes = re.findall(r"'((?:[^'\\\\]|\\\\.)*)'", m.group(1))
    print("notes:", len(notes))
    body = "宝冠军绘卷 v1.1.6\n\n" + "\n".join(f"- {n}" for n in notes)

    # 1. 建 tag 对象 + tag ref，指向新提交
    status, tag_obj = call(
        "POST", f"/repos/{REPO}/git/tags",
        {"tag": TAG, "message": "宝冠军绘卷 v1.1.6", "object": new_sha, "type": "commit"},
    )
    assert status == 201, f"create tag object failed: {status} {tag_obj}"
    print("tag object:", tag_obj["sha"])
    status, ref = call(
        "POST", f"/repos/{REPO}/git/refs",
        {"ref": f"refs/tags/{TAG}", "sha": tag_obj["sha"]},
    )
    assert status == 201, f"create tag ref failed: {status} {ref}"
    print("tag ref created")

    # 2. 建 Release（published 会触发 android-apk.yml 自动构建 APK）
    status, new_rel = call(
        "POST", f"/repos/{REPO}/releases",
        {
            "tag_name": TAG,
            "target_commitish": new_sha,
            "name": TAG,
            "body": body,
            "draft": False,
            "prerelease": False,
        },
    )
    assert status == 201, f"create release failed: {status} {new_rel}"
    print("new release id:", new_rel["id"], "url:", new_rel["html_url"])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
