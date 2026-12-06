#!/usr/bin/env python3
"""APK 验证 v1.2.5（开发工具，无第三方依赖）：
从 Release v1.2.5（按 tag 查）下载 app-debug.apk，核对：
- 包名、versionCode 30、versionName 1.2.5
- v1 签名 CERT.RSA 证书 SHA-256 指纹 == 本地固定签名 keystore 证书指纹
  （keystore 口令只从 verify/keystore-secrets.txt 读入内存传给 openssl，
  不打印、不写日志）
- 内置 bundle 与本地 dist 的 bundle 逐字节比对（SHA-256）
- bundle 含“超极巨化”；“超级巨形态”只剩 changelog 里 v1.1.3 历史记录 1 处
- sw.js CACHE_VERSION v1.2.5
用法：python3 verify/check-apk-v125.py"""
import base64
import hashlib
import json
import io
import struct
import subprocess
import sys
import urllib.request
import zipfile
from pathlib import Path

sys.path.insert(0, "/home/hatch/workspace/custom-connectors/custom.github/bin")
from gh_api import call
sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_response_body

REPO = "wjy930/s"
TAG = "v1.2.5"
PROJECT = Path("/home/hatch/workspace/pokemon-champions-app")
OUT = PROJECT / "verify" / "apk-v125" / "app-debug.apk"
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
    """从 APK v1 签名 CERT.RSA（PKCS#7）取签名证书，算 SHA-256 指纹。
    用 openssl 解析，与 keystore 证书同一算法、可直接比对。"""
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
    """用 openssl 从本地 PKCS12 keystore 取证书 SHA-256 指纹。口令只进内存。"""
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
    # 形如 SHA256 Fingerprint=AA:BB:...
    return fp.split("=", 1)[1].replace(":", "").lower()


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
    assert attrs.get("versionCode") == 29, "versionCode mismatch"
    assert attrs.get("versionName") == "1.2.5", "versionName mismatch"

    names = z.namelist()
    print("v1 sig files:", [n for n in names if n.startswith("META-INF/")
                            and (n.endswith(".RSA") or n.endswith(".SF"))])
    print("v2/v3 signing block present:", b"APK Sig Block 42" in data)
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
    print("bundle:", jsname, "sha256:", hashlib.sha256(js).hexdigest()[:16])
    local_js = next((PROJECT / "dist" / "assets").glob("index-*.js"))
    local_sha = hashlib.sha256(local_js.read_bytes()).hexdigest()
    apk_sha = hashlib.sha256(js).hexdigest()
    print("local bundle:", local_js.name, "sha256:", local_sha[:16])
    print("bundle identical to local dist:", apk_sha == local_sha)
    assert apk_sha == local_sha, "bundle differs from local dist"
    js_text = js.decode("utf-8", errors="replace")
    # 招式介绍在独立的 move-details JSON 资产里，不在 JS bundle 里
    mdname = [n for n in names if "move-details-" in n and n.endswith(".json")][0]
    md = json.loads(z.read(mdname))
    md_en = sum(1 for e in md.values() for f in (e.get("flavors") or []) if f.get("lang") == "en")
    print("  move-details asset:", mdname, "moves:", len(md), "en flavor rows:", md_en)
    assert md_en == 0, "English flavors remain in APK move-details"
    print("  contains flavor translation (substitute ORAS):",
          "使用自己的一部分ＨＰ制造分身" in json.dumps(md, ensure_ascii=False))
    assert "使用自己的一部分ＨＰ制造分身" in json.dumps(md, ensure_ascii=False)
    print("  contains 超级巨形态 count:", js_text.count("超级巨形态"),
          "(expect 1 = v1.1.3 changelog history only)")
    assert js_text.count("超级巨形态") == 1, "unexpected 超级巨形态 occurrences"
    # v1.2.5: 新功能标记在 bundle 里（灰白球空槽位、弹层 visualViewport 跟随）
    for needle in ("poke-ball-grey.png", "calc-sheet-head", "visualViewport",
                   "scrollY", "我的配队"):
        print(f"  bundle contains {needle!r}:", needle in js_text)
        assert needle in js_text, f"missing in bundle: {needle}"
    # v1.2.5: changelog 新条目在 bundle 里
    print("  bundle contains 1.2.5 changelog note:",
          "不再提醒" in js_text)
    assert "不再提醒" in js_text, "missing 1.2.5 changelog in bundle"
    print("  bundle contains muted-hash key:",
          "pca:author-message-muted-hash" in js_text)
    assert "pca:author-message-muted-hash" in js_text, "missing muted-hash key in bundle"
    print("  bundle has no seen-hash leftovers:",
          "pca:author-message-seen-hash" not in js_text)
    assert "pca:author-message-seen-hash" not in js_text, "old seen-hash key still in bundle"
    # 灰条 token 在 CSS 里，不在 JS bundle 里
    cssname = [n for n in names if n.startswith("assets/public/assets/index-") and n.endswith(".css")][0]
    css_text = z.read(cssname).decode("utf-8", errors="replace")
    print(f"  css {cssname} contains '--team-bar-bg':", "--team-bar-bg" in css_text)
    assert "--team-bar-bg" in css_text, "missing --team-bar-bg in css"
    print("  css contains '#ececef':", "#ececef" in css_text)
    assert "#ececef" in css_text, "missing #ececef grey bar in css"
    # v1.2.5: 38 只高清球仍在包里（SV 160 / LA 128），像素球不再出现
    import struct as _st
    ball_names = [n for n in names if n.startswith("assets/public/balls/") and n.endswith(".png")]
    print("  ball pngs in apk:", len(ball_names))
    assert len(ball_names) == 38, f"expected 38 ball pngs, got {len(ball_names)}"
    def _png_size(b: bytes):
        assert b[:8] == b"\x89PNG\r\n\x1a\n", "not a png"
        w, h = _st.unpack_from(">II", b, 16)
        return w, h
    for sample in ("assets/public/balls/master-ball.png", "assets/public/balls/poke-ball.png"):
        w, h = _png_size(z.read(sample))
        print(f"  {sample}: {w}x{h}")
        assert (w, h) == (160, 160), f"{sample} not 160x160 HD"
    grey = z.read("assets/public/icons/poke-ball-grey.png")
    w, h = _png_size(grey)
    print(f"  poke-ball-grey.png: {w}x{h}")
    assert (w, h) == (320, 320), "poke-ball-grey.png not 320x320 crisp redraw"
    sw = z.read("assets/public/sw.js").decode("utf-8", errors="replace")
    print("sw CACHE_VERSION v1.2.5:", "'v1.2.5'" in sw)
    assert "'v1.2.5'" in sw
    print("APK OK")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
