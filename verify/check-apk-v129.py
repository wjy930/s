#!/usr/bin/env python3
"""APK 验证 v1.2.9（开发工具，无第三方依赖）：
从 Release v1.2.9（按 tag 查）下载 app-debug.apk，核对：
- 包名、versionCode 34、versionName 1.2.9
- v1 签名 CERT.RSA 证书 SHA-256 指纹 == 本地固定签名 keystore 证书指纹
  （keystore 口令只从 verify/keystore-secrets.txt 读入内存传给 openssl，
  不打印、不写日志）
- 内置 bundle 与本地 dist 的 bundle 逐字节比对（SHA-256）
- 道具种子：1624 条，五组（携带 199、进化 179、树果 68、恢复药品 105、
  贵重 1073），宝冠军可带 173，无 machine 组、无 tm-materials、无 tm01/hm01
- 道具图标：assets/public/icons/items/*.png 共 1625 张；抽查水之石 40×40、
  生命宝珠 40×40、王者之证回落 PokeAPI 30×30
- bundle 里图标用相对路径 icons/items/（无 "/icons/items/" 绝对路径）
- sw.js CACHE_VERSION v1.2.9；bundle 含 1.2.9 changelog；CSS 道具图标平滑渲染
用法：python3 verify/check-apk-v129.py"""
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
TAG = "v1.2.9"
PROJECT = Path("/home/hatch/workspace/pokemon-champions-app")
OUT = PROJECT / "verify" / "apk-v129" / "app-debug.apk"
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
    assert attrs.get("versionCode") == 34, "versionCode mismatch"
    assert attrs.get("versionName") == "1.2.9", "versionName mismatch"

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
    assert hashlib.sha256(js).hexdigest() == hashlib.sha256(local_js.read_bytes()).hexdigest(), "bundle differs from local dist"
    js_text = js.decode("utf-8", errors="replace")
    print("  bundle contains relative icons/items/:", "icons/items/" in js_text)
    assert "icons/items/" in js_text
    print("  bundle contains absolute \"/icons/items/\":", '"/icons/items/' in js_text)
    assert '"/icons/items/' not in js_text, "absolute /icons/items/ path remains in bundle"
    print("  bundle contains 1.2.9 changelog note:", "道具图鉴删了“招式学习”组" in js_text)
    assert "道具图鉴删了“招式学习”组" in js_text, "missing 1.2.9 changelog in bundle"

    # 道具种子
    idname = [n for n in names if "item-details-" in n and n.endswith(".json")][0]
    items = json.loads(z.read(idname))
    groups = Counter(v["group"] for v in items.values())
    champs = sum(1 for v in items.values() if v["champions"])
    print("  item-details asset:", idname, "total:", len(items), "groups:", dict(groups), "champions:", champs)
    assert len(items) == 1624, f"expected 1624 items, got {len(items)}"
    assert dict(groups) == {"held": 199, "evolution": 179, "berry": 68, "medicine": 105, "other": 1073}, f"group counts mismatch: {dict(groups)}"
    assert champs == 173
    assert "water-stone" in items and items["water-stone"]["group"] == "evolution"
    assert not any(v["group"] == "machine" for v in items.values()), "machine group remains"
    assert not any(v["category"] == "tm-materials" for v in items.values()), "tm-materials remain"
    assert "tm01" not in items and "hm01" not in items, "machine items remain"

    # 道具图标
    icon_names = [n for n in names if n.startswith("assets/public/icons/items/") and n.endswith(".png")]
    print("  item icons in apk:", len(icon_names))
    assert len(icon_names) == 1625, f"expected 1625 item icons, got {len(icon_names)}"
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

    sw = z.read("assets/public/sw.js").decode("utf-8", errors="replace")
    print("sw CACHE_VERSION v1.2.9:", "'v1.2.9'" in sw)
    assert "'v1.2.9'" in sw
    print("ALL CHECKS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
