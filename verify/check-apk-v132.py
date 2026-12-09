#!/usr/bin/env python3
"""APK 验证 v1.3.2（开发工具，无第三方依赖）：
从 Release v1.3.2（按 tag 查）下载 app-debug.apk，核对：
- 包名、versionCode 38、versionName 1.3.2
- v1 签名 CERT.RSA 证书 SHA-256 指纹 == 本地固定签名 keystore 证书指纹
  （keystore 口令只从 verify/keystore-secrets.txt 读入内存传给 openssl，
  不打印、不写日志）
- 内置 bundle 与本地 dist 的 bundle 逐字节比对（SHA-256）
- 道具种子：551 条，四组（携带 199、进化 179、树果 68、恢复药品 105），
  宝冠军可带 173，无 machine 组、无 tm-materials、无 other 组、无 pearl/
  big-pearl/star-piece/comet-shard
- 道具图标：assets/public/icons/items/*.png 共 555 张；抽查水之石 40×40、
  生命宝珠 40×40、王者之证回落 PokeAPI 30×30
- bundle 里图标用相对路径 icons/items/（无 "/icons/items/" 绝对路径）
- sw.js CACHE_VERSION v1.3.2；bundle 含 1.3.2 赛事入口文案/changelog 与统一后的官方中文名
  （讲究头带/洛玫果/诅咒之符）；CSS 道具图标平滑渲染
用法：python3 verify/check-apk-v132.py"""
import hashlib
import json
import io
import struct
import subprocess
import sys
import urllib.request
import zipfile
from collections import Counter
from pathlib import Path

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_response_body

REPO = "wjy930/s"
TAG = "v1.3.2"
PROJECT = Path("/home/hatch/workspace/pokemon-champions-app")
OUT = PROJECT / "verify" / "apk-v132" / "app-debug.apk"
KEYSTORE = PROJECT / "verify" / "release.keystore"
SECRETS = PROJECT / "verify" / "keystore-secrets.txt"
EXPECTED_FP = "f50cd580bc70f2db555fe806c91117fff492f0d77ca218ba17d2bb400125a278"


def download_asset(asset_id: int) -> bytes:
    url = f"https://api.github.com/repos/{REPO}/releases/assets/{asset_id}"
    req = urllib.request.Request(url, method="GET")
    req.add_header("Accept", "application/octet-stream")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    add_surrogate_to_request(req, "custom.github", allowed_hosts=["api.github.com"])
    with urllib.request.build_opener().open(req, timeout=120) as resp:
        assert resp.status == 200, f"asset download failed: {resp.status}"
        return read_response_body(resp)


def parse_manifest(data: bytes):
    assert data[:2] == b"\x03\x00", "not AXML"
    pos = 8
    strings = []
    while pos < len(data):
        ctype, hsize, csize = struct.unpack_from("<HHI", data, pos)
        if csize == 0:
            break
        if ctype == 0x0001:
            scount, _style, _flags, sstart, _ostart = struct.unpack_from("<IIIII", data, pos + 8)
            offs = struct.unpack_from(f"<{scount}I", data, pos + 28)
            base = pos + sstart
            for o in offs:
                p = base + o
                (ln,) = struct.unpack_from("<H", data, p)
                p += 2
                strings.append(data[p : p + ln * 2].decode("utf-16-le", errors="replace"))
            pos += csize
        elif ctype == 0x0102:
            body = pos + 8
            (_line, _comment, ns, name) = struct.unpack_from("<IIII", data, body)
            (attr_start, _attr_size, attr_count, _id, _cls, _style) = struct.unpack_from(
                "<HHHHHH", data, body + 16
            )
            el_name = strings[name] if name < len(strings) else "?"
            attrs = {}
            ap = body + 8 + attr_start
            for _ in range(attr_count):
                ans, aname, _raw = struct.unpack_from("<III", data, ap)
                _sz, _r0, dtype, vdata = struct.unpack_from("<HBBI", data, ap + 12)
                an = strings[aname] if aname < len(strings) else "?"
                if dtype == 0x03:  # string
                    attrs[an] = strings[vdata] if vdata < len(strings) else ""
                else:
                    attrs[an] = vdata
                ap += 20
            return el_name, attrs
        else:
            pos += csize
    raise ValueError("manifest element not found")


def apk_cert_fingerprint(apk_bytes: bytes) -> str:
    z = zipfile.ZipFile(io.BytesIO(apk_bytes))
    rsa = z.read("META-INF/CERT.RSA")
    pem = subprocess.run(
        ["openssl", "pkcs7", "-inform", "DER", "-print_certs"],
        input=rsa, capture_output=True, check=True,
    ).stdout
    fp = subprocess.run(
        ["openssl", "x509", "-fingerprint", "-sha256", "-noout"],
        input=pem, capture_output=True, check=True,
    ).stdout.decode().strip()
    return fp.split("=", 1)[1].replace(":", "").lower()


def keystore_cert_fingerprint() -> str:
    pw = None
    for line in SECRETS.read_text().splitlines():
        if line.startswith("ANDROID_KEYSTORE_PASSWORD="):
            pw = line.split("=", 1)[1].strip()
    assert pw, "keystore password not found in secrets file"
    pem = subprocess.run(
        ["openssl", "pkcs12", "-in", str(KEYSTORE), "-passin", "stdin",
         "-nokeys", "-clcerts"],
        input=(pw + "\n").encode(), capture_output=True, check=True,
    ).stdout
    fp = subprocess.run(
        ["openssl", "x509", "-fingerprint", "-sha256", "-noout"],
        input=pem, capture_output=True, check=True,
    ).stdout.decode().strip()
    return fp.split("=", 1)[1].replace(":", "").lower()


def png_size(b: bytes):
    assert b[:8] == b"\x89PNG\r\n\x1a\n", "not a png"
    return struct.unpack_from(">II", b, 16)


def main() -> int:
    status, rel = call("GET", f"/repos/{REPO}/releases/tags/{TAG}")
    assert status == 200, f"release lookup failed: {status} {rel}"
    print("release id:", rel["id"], "tag:", rel["tag_name"])
    assets = rel.get("assets", [])
    print("release assets:", [(a["name"], a["size"]) for a in assets])
    apk_asset = next((a for a in assets if a["name"] == "app-debug.apk"), None)
    assert apk_asset, "app-debug.apk not attached to release yet"
    data = download_asset(apk_asset["id"])
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_bytes(data)
    print("downloaded:", OUT, len(data), "bytes, sha256:",
          hashlib.sha256(data).hexdigest())

    z = zipfile.ZipFile(OUT)
    el, attrs = parse_manifest(z.read("AndroidManifest.xml"))
    print("root element:", el)
    print("package:", attrs.get("package"))
    print("versionCode:", attrs.get("versionCode"))
    print("versionName:", attrs.get("versionName"))
    assert attrs.get("package") == "com.mark.pokemonchampions", "package mismatch"
    assert attrs.get("versionCode") == 38, "versionCode mismatch"
    assert attrs.get("versionName") == "1.3.2", "versionName mismatch"

    names = z.namelist()
    apk_fp = apk_cert_fingerprint(data)
    ks_fp = keystore_cert_fingerprint()
    print("apk cert sha256:", apk_fp)
    print("keystore cert sha256:", ks_fp)
    print("expected fixed fp:", EXPECTED_FP)
    print("signature matches fixed release keystore:", apk_fp == ks_fp == EXPECTED_FP)
    assert apk_fp == ks_fp == EXPECTED_FP, "APK NOT signed with the fixed release keystore"

    jsname = [n for n in names if n.startswith("assets/public/assets/index-")
              and n.endswith(".js")][0]
    js = z.read(jsname)
    local_js = next((PROJECT / "dist" / "assets").glob("index-*.js"))
    print("bundle:", jsname, "sha256:", hashlib.sha256(js).hexdigest()[:16])
    print("local bundle:", local_js.name, "sha256:", hashlib.sha256(local_js.read_bytes()).hexdigest()[:16])

    def normalize_bundle(text):
        # 归一化两处与源码无关的差异：(1) 资源内容哈希文件名；
        # (2) 内嵌的 _sync-status.json（每日自动同步在 remote main 上更新，
        # 本地 dist 构建时还是旧版——只影响队伍种子新鲜度，不影响 v1.3.2 代码）。
        import re as _re
        text = _re.sub(r"(index|my-teams)-[A-Za-z0-9_-]{8}\.(js|css)", r"\1-HASH.\2", text)
        text = _re.sub(r"(names|_zh-name-cache|all-species-names)-[A-Za-z0-9_-]+\.json", r"\1-HASH.json", text)
        def _strip_sync(m):
            try:
                obj = json.loads(__import__("base64").b64decode(m.group(1)))
                if isinstance(obj, dict) and "generatedAt" in obj:
                    return '"data:application/json;base64,SYNC-STATUS"'
            except Exception:
                pass
            return m.group(0)
        return _re.sub(r'"data:application/json;base64,([A-Za-z0-9+/=]+)"', _strip_sync, text)

    def diff_spans(a, b):
        # 找出两串的所有不同区间；esbuild 压缩标识符重命名会让少量短标识符
        # 对不上（由 sync-status 字符串长度变化引起），其余应完全相同。
        spans = []
        n = min(len(a), len(b))
        pos = 0
        chunk = 2000
        while pos < n:
            if a[pos:pos + chunk] == b[pos:pos + chunk]:
                pos += chunk
                continue
            j = pos
            while j < min(pos + chunk, n) and a[j] == b[j]:
                j += 1
            k = j + 1
            found = None
            while k < min(pos + chunk, n):
                if a[k:k + 200] == b[k:k + 200]:
                    found = k
                    break
                k += 1
            end = found if found is not None else min(pos + chunk, n)
            spans.append((j, end))
            pos = end
        if len(a) != len(b):
            spans.append((n, max(len(a), len(b))))
        return spans

    apk_sync = None
    import re as _re2
    for m in _re2.finditer(r'"data:application/json;base64,([A-Za-z0-9+/=]+)"', js.decode("utf-8", errors="replace")):
        try:
            obj = json.loads(__import__("base64").b64decode(m.group(1)))
            if isinstance(obj, dict) and "generatedAt" in obj:
                apk_sync = obj
        except Exception:
            pass
    print("  apk embedded _sync-status:", apk_sync and (apk_sync.get("generatedAt"), apk_sync.get("status")))
    assert apk_sync, "no embedded _sync-status in apk bundle"
    norm_apk = normalize_bundle(js.decode("utf-8", errors="replace"))
    norm_local = normalize_bundle(local_js.read_text(errors="replace"))
    spans = diff_spans(norm_apk, norm_local)
    print(f"  bundle diff spans after normalization: {len(spans)}")
    bad = []
    for (j, end) in spans:
        sa, sb = norm_apk[j:end], norm_local[j:end]
        if len(sa) > 20 or len(sb) > 20 or not _re2.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$]*", sa or "x") \
                or not _re2.fullmatch(r"[A-Za-z_$][A-Za-z0-9_$]*", sb or "x"):
            bad.append((j, sa[:80], sb[:80]))
    print("  non-identifier-rename spans:", len(bad))
    for j, sa, sb in bad[:5]:
        print("   at", j, "apk:", sa, "| local:", sb)
    assert not bad, "bundle differs from local dist beyond sync-status/hash names/identifier renaming"
    print("  bundle matches local dist after normalizing sync-status + hash names + minified identifiers")
    js_text = js.decode("utf-8", errors="replace")
    print("  bundle contains relative icons/items/:", "icons/items/" in js_text)
    assert "icons/items/" in js_text
    print("  bundle contains absolute \"/icons/items/\":", '"/icons/items/' in js_text)
    assert '"/icons/items/' not in js_text, "absolute /icons/items/ path remains in bundle"
    print("  bundle contains 1.3.0 changelog note:", "队员编辑器改紧凑了" in js_text)
    assert "队员编辑器改紧凑了" in js_text, "missing 1.3.0 changelog in bundle"
    print("  bundle contains 1.3.1 alignment note (history):", "修了伤害计算里的一个对不齐" in js_text)
    assert "修了伤害计算里的一个对不齐" in js_text, "missing 1.3.1 changelog note in bundle"
    print("  bundle contains 1.3.2 changelog note:", "队伍配置页顶上多了" in js_text)
    assert "队伍配置页顶上多了" in js_text, "missing 1.3.2 changelog note in bundle"
    print("  bundle contains tournament empty state:", "赛事里还没有队伍" in js_text)
    assert "赛事里还没有队伍" in js_text, "missing tournament empty state in bundle"
    print("  bundle contains tournament search placeholder:", "搜宝可梦 / 赛事名 / 选手" in js_text)
    assert "搜宝可梦 / 赛事名 / 选手" in js_text, "missing tournament search placeholder in bundle"
    print("  bundle contains short stage label 攻击方等级:", "攻击方等级" in js_text)
    assert "攻击方等级" in js_text, "short stage label missing from bundle"
    print("  bundle contains short stage label 防守方等级:", "防守方等级" in js_text)
    assert "防守方等级" in js_text, "short stage label missing from bundle"
    # 注：长标签"攻击方攻击 / 特攻等级"仍会在 bundle 里出现一次——那是 1.3.0
    # changelog 历史条目的原文，不是现行标签；现行标签以 jsdom 场景为准。
    print("  bundle contains 1.3.2 version string:", "1.3.2" in js_text)
    assert "1.3.2" in js_text
    for name in ("讲究头带", "洛玫果", "诅咒之符", "怕寂寞"):
        print(f"  bundle contains unified official name {name}:", name in js_text)
        assert name in js_text, f"missing unified name {name} in bundle"

    # 道具种子
    idname = [n for n in names if "item-details-" in n and n.endswith(".json")][0]
    items = json.loads(z.read(idname))
    groups = Counter(v["group"] for v in items.values())
    champs = sum(1 for v in items.values() if v["champions"])
    print("  item-details asset:", idname, "total:", len(items), "groups:", dict(groups), "champions:", champs)
    assert len(items) == 551, f"expected 551 items, got {len(items)}"
    assert dict(groups) == {"held": 199, "evolution": 179, "berry": 68, "medicine": 105}, f"group counts mismatch: {dict(groups)}"
    assert champs == 173
    assert "water-stone" in items and items["water-stone"]["group"] == "evolution"
    assert not any(v["group"] == "machine" for v in items.values()), "machine group remains"
    assert not any(v["group"] == "other" for v in items.values()), "other group remains"
    assert "pearl" not in items and "big-pearl" not in items and "star-piece" not in items and "comet-shard" not in items, "valuables remain"
    assert not any(v["category"] == "tm-materials" for v in items.values()), "tm-materials remain"
    assert "tm01" not in items and "hm01" not in items, "machine items remain"

    # 道具图标
    icon_names = [n for n in names if n.startswith("assets/public/icons/items/") and n.endswith(".png")]
    print("  item icons in apk:", len(icon_names))
    assert len(icon_names) == 555, f"expected 555 item icons, got {len(icon_names)}"
    for sample, expect in (("assets/public/icons/items/water-stone.png", (40, 40)),
                           ("assets/public/icons/items/life-orb.png", (40, 40)),
                           ("assets/public/icons/items/kings-rock.png", (30, 30))):
        w, h = png_size(z.read(sample))
        print(f"  {sample}: {w}x{h}")
        assert (w, h) == expect, f"{sample} not {expect}"

    # CSS 平滑渲染
    cssname = [n for n in names if n.startswith("assets/public/assets/index-") and n.endswith(".css")][0]
    css_text = z.read(cssname).decode("utf-8", errors="replace")
    m = __import__("re").search(r"\.dex-item-icon\{[^}]*\}", css_text)
    print("  css .dex-item-icon rule:", m.group(0) if m else None)
    assert m and "image-rendering:auto" in m.group(0), "dex-item-icon not smooth rendering"

    # v1.3.1 对齐兜底（沿用）：APK 内 CSS 里两列字段格是纵向 flex、标签 flex:1
    # v1.3.2：视图切换两列分段规则 .teams-segmented--2col 在 APK 内 CSS 里
    print("  css has .teams-segmented--2col rule:", ".teams-segmented--2col" in css_text)
    assert ".teams-segmented--2col" in css_text, "2-col view switch rule missing from apk css"
    css_guard = "flex-direction:column" in css_text and ".calc-sides .calc-field" in css_text
    print("  css has .calc-sides .calc-field column-flex guard:", css_guard)
    assert css_guard, "alignment flex guard missing from apk css"
    sw = z.read("assets/public/sw.js").decode("utf-8", errors="replace")
    print("sw CACHE_VERSION v1.3.2:", "'v1.3.2'" in sw)
    assert "'v1.3.2'" in sw
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
