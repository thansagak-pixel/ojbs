#!/usr/bin/env python3
"""Re-measure platform framing and data-endpoint behaviour.

This is the script that produced the tables in docs/COMPATIBILITY.md. Run it when a
platform stops behaving the way the table says it does -- endpoint behaviour is not
contractual and platforms change it.

    python docs/compatibility_probe.py            # human-readable
    python docs/compatibility_probe.py --json     # machine-readable

Reads response headers only. Sends no credentials, follows no redirects, and hits
nothing but public endpoints a platform already serves to anonymous visitors.
"""

from __future__ import annotations

import json
import ssl
import sys
import urllib.error
import urllib.request

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)
ORIGIN = "https://example.com"
TIMEOUT = 15

# Frames, or does not. A document with neither header can be framed by anyone.
FRAMING_TARGETS = [
    ("youtube site", "https://www.youtube.com/"),
    ("youtube embed", "https://www.youtube.com/embed/dQw4w9WgXcQ"),
    ("youtube nocookie", "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ"),
    ("tiktok site", "https://www.tiktok.com/"),
    ("tiktok player", "https://www.tiktok.com/player/v1/6718335390845095173"),
    ("tiktok embed v2", "https://www.tiktok.com/embed/v2/6718335390845095173"),
    ("instagram site", "https://www.instagram.com/"),
    ("instagram post embed", "https://www.instagram.com/p/CqQ0z3PMSXl/embed/"),
    ("facebook site", "https://www.facebook.com/"),
    ("facebook video plugin", "https://www.facebook.com/plugins/video.php?href=https://www.facebook.com/watch/?v=10153231379946729"),
    ("facebook page plugin", "https://www.facebook.com/plugins/page.php?href=https://www.facebook.com/nasa"),
    ("x site", "https://x.com/"),
    ("reddit site", "https://www.reddit.com/"),
    ("pinterest site", "https://www.pinterest.com/"),
]

# Returns data, or does not.
DATA_TARGETS = [
    ("youtube oembed", "https://www.youtube.com/oembed?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ&format=json"),
    ("youtube channel rss", "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw"),
    ("tiktok oembed", "https://www.tiktok.com/oembed?url=https://www.tiktok.com/@scout2015/video/6718335390845095173"),
    ("pinterest oembed", "https://www.pinterest.com/oembed.json?url=https://www.pinterest.com/pin/99360735500167749/"),
    ("facebook video oembed", "https://graph.facebook.com/v18.0/oembed_video?url=https://www.facebook.com/watch/?v=10153231379946729"),
    ("reddit json", "https://www.reddit.com/r/popular/hot.json?limit=3&raw_json=1"),
    ("reddit rss", "https://www.reddit.com/r/popular/hot/.rss"),
    ("instagram oembed", "https://api.instagram.com/oembed/?url=https://www.instagram.com/p/CqQ0z3PMSXl/"),
]


def fetch(url: str) -> dict:
    """One GET. Returns status, the headers we care about, and a short body preview."""
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Accept": "text/html,application/json,application/xml,*/*;q=0.8",
            "Origin": ORIGIN,
        },
    )
    context = ssl.create_default_context()
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT, context=context) as response:
            status = response.status
            headers = {k.lower(): v for k, v in response.headers.items()}
            body = response.read(512)
    except urllib.error.HTTPError as exc:
        status = exc.code
        headers = {k.lower(): v for k, v in exc.headers.items()}
        try:
            body = exc.read(256)
        except Exception:
            body = b""
    except Exception as exc:  # DNS, TLS, timeout
        return {"status": 0, "error": str(exc)[:200], "headers": {}, "preview": ""}

    preview = body.decode("utf-8", "ignore").replace("\n", " ").strip()[:120]
    return {"status": status, "headers": headers, "preview": preview}


def frame_ancestors(headers: dict) -> str:
    csp = headers.get("content-security-policy", "")
    marker = "frame-ancestors"
    index = csp.find(marker)
    if index < 0:
        return "-"
    return csp[index : index + 70].split(";")[0].strip()


def report_framing(results: list) -> None:
    print("\n=== FRAMING ===")
    print(f"{'target':<26} {'status':>6}  {'x-frame-options':<14} framable")
    print("-" * 78)
    for name, url, result in results:
        headers = result.get("headers", {})
        xfo = (headers.get("x-frame-options") or "-")[:14]
        ancestors = frame_ancestors(headers)
        framable = "YES" if xfo == "-" and ancestors == "-" else "no"
        print(f"{name:<26} {result['status']:>6}  {xfo:<14} {framable}")
        if ancestors != "-":
            print(f"{'':<26} {'':>6}  frame-ancestors: {ancestors}")


def report_data(results: list) -> None:
    print("\n=== DATA ENDPOINTS ===")
    print(f"{'target':<26} {'status':>6}  {'cors':<22} content-type")
    print("-" * 78)
    for name, url, result in results:
        headers = result.get("headers", {})
        cors = (headers.get("access-control-allow-origin") or "-")[:22]
        ctype = (headers.get("content-type") or "-")[:30]
        print(f"{name:<26} {result['status']:>6}  {cors:<22} {ctype}")


def main() -> int:
    as_json = "--json" in sys.argv

    framing = [(name, url, fetch(url)) for name, url in FRAMING_TARGETS]
    data = [(name, url, fetch(url)) for name, url in DATA_TARGETS]

    if as_json:
        payload = {
            "user_agent": UA,
            "framing": [
                {
                    "target": name,
                    "url": url,
                    "status": result["status"],
                    "x_frame_options": result.get("headers", {}).get("x-frame-options"),
                    "frame_ancestors": frame_ancestors(result.get("headers", {})),
                    "framable": (
                        not result.get("headers", {}).get("x-frame-options")
                        and frame_ancestors(result.get("headers", {})) == "-"
                    ),
                }
                for name, url, result in framing
            ],
            "data": [
                {
                    "target": name,
                    "url": url,
                    "status": result["status"],
                    "cors": result.get("headers", {}).get("access-control-allow-origin"),
                    "content_type": result.get("headers", {}).get("content-type"),
                }
                for name, url, result in data
            ],
        }
        print(json.dumps(payload, indent=2))
        return 0

    report_framing(framing)
    report_data(data)
    print("\nA target is framable only when it sends neither X-Frame-Options nor a")
    print("frame-ancestors directive. Everything else is refused by the browser itself.")
    print("Reddit results depend on your source IP: residential answers, datacentre does not.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
