#!/usr/bin/env python3
"""
OJBS — Open Social Browser
Zero-dependency backend (Python 3.9+ standard library only).

Responsibilities
----------------
1. Serve the static single-page browser shell.
2. Normalise public oEmbed metadata for allowlisted platforms.
3. Fetch + parse allowlisted public RSS/Atom feeds (YouTube channels, subreddits).
4. Proxy allowlisted public JSON endpoints (Reddit) with graceful degradation.
5. Never accept arbitrary URLs: every upstream host is allowlisted below.

Design constraints
------------------
* No third-party packages. No build step. No database.
* No credentials are ever stored, sent upstream, or logged.
* Upstream requests carry no cookies and no user identifier.
* Every upstream fetch has a hard timeout, a byte cap, and a TTL cache.
"""

from __future__ import annotations

import gzip
import html
import json
import os
import re
import socket
import ssl
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

# ---------------------------------------------------------------------------
# Configuration
# ---------------------------------------------------------------------------

HOST = os.environ.get("HOST", "0.0.0.0")
PORT = int(os.environ.get("PORT", "8000"))
APP_DIR = os.path.join(os.path.dirname(os.path.abspath(__file__)), "app")

UPSTREAM_TIMEOUT = float(os.environ.get("UPSTREAM_TIMEOUT", "12"))
MAX_UPSTREAM_BYTES = int(os.environ.get("MAX_UPSTREAM_BYTES", str(4 * 1024 * 1024)))
CACHE_TTL = float(os.environ.get("CACHE_TTL", "300"))
CACHE_MAX_ENTRIES = int(os.environ.get("CACHE_MAX_ENTRIES", "512"))
RATE_LIMIT_PER_MIN = int(os.environ.get("RATE_LIMIT_PER_MIN", "180"))

# A browser-shaped UA is used because several public endpoints reject the
# default Python UA outright. It identifies us honestly as a browser client.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)

VERSION = "2.4.0"

_SSL_CTX = ssl.create_default_context()

# ---------------------------------------------------------------------------
# Allowlists — the security boundary. Nothing outside these is ever fetched.
# ---------------------------------------------------------------------------

# oEmbed providers: canonical endpoint per platform.
OEMBED_PROVIDERS: dict[str, str] = {
    "youtube.com": "https://www.youtube.com/oembed?format=json&url={}",
    "www.youtube.com": "https://www.youtube.com/oembed?format=json&url={}",
    "m.youtube.com": "https://www.youtube.com/oembed?format=json&url={}",
    "www.youtube-nocookie.com": "https://www.youtube.com/oembed?format=json&url={}",
    "youtu.be": "https://www.youtube.com/oembed?format=json&url={}",
    "tiktok.com": "https://www.tiktok.com/oembed?url={}",
    "www.tiktok.com": "https://www.tiktok.com/oembed?url={}",
    "pinterest.com": "https://www.pinterest.com/oembed.json?url={}",
    "www.pinterest.com": "https://www.pinterest.com/oembed.json?url={}",
    "twitter.com": "https://publish.twitter.com/oembed?url={}",
    "www.twitter.com": "https://publish.twitter.com/oembed?url={}",
    "x.com": "https://publish.twitter.com/oembed?url={}",
    "www.x.com": "https://publish.twitter.com/oembed?url={}",
    "facebook.com": "https://graph.facebook.com/v18.0/oembed_video?url={}",
    "www.facebook.com": "https://graph.facebook.com/v18.0/oembed_video?url={}",
}

# Hosts permitted for raw feed / JSON fetching, with their allowed path shapes.
FEED_HOSTS = {
    "www.youtube.com": [re.compile(r"^/feeds/videos\.xml$")],
    "youtube.com": [re.compile(r"^/feeds/videos\.xml$")],
    "www.reddit.com": [
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/(hot|new|top|rising)\.rss$"),
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/\.rss$"),
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/comments/[a-z0-9]{4,12}/\.rss$"),
    ],
    "rss.reddit.com": [re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/(hot|new|top|rising)$")],
}

JSON_HOSTS = {
    "www.reddit.com": [
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/(hot|new|top|rising)\.json$"),
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/\.json$"),
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/comments/[a-z0-9]{4,12}\.json$"),
        re.compile(r"^/r/[A-Za-z0-9_+]{1,64}/about\.json$"),
    ],
}

# Channels may be resolved from a public channel page (best effort).
CHANNEL_HOSTS = {
    "www.youtube.com": [re.compile(r"^/(@[A-Za-z0-9_.\-]{1,64}|c/[A-Za-z0-9_.\-]{1,64}|channel/UC[A-Za-z0-9_\-]{20,24})/?$")],
    "youtube.com": [re.compile(r"^/(@[A-Za-z0-9_.\-]{1,64}|c/[A-Za-z0-9_.\-]{1,64}|channel/UC[A-Za-z0-9_\-]{20,24})/?$")],
}

# TikTok publishes a creator embed page that lists a creator's recent videos and
# sends no framing headers, so creator browsing is available without an API.
EMBED_HOSTS = {
    "www.tiktok.com": [re.compile(r"^/embed/@[A-Za-z0-9_.]{2,32}$")],
}

# YouTube's public search-suggestion endpoint. It needs no key, no account and no
# cookie; it is the same endpoint the youtube.com search box calls on every
# keystroke. The query is the only variable part of the URL and it is validated
# before the URL is built.
SUGGEST_HOSTS = {
    "suggestqueries.google.com": [re.compile(r"^/complete/search$")],
}

# Bluesky's public AppView. These XRPC reads answer anonymously. The documented
# alias public.api.bsky.app returns 403 for searchPosts, so the host that actually
# serves the request is the one named here.
BSKY_HOSTS = {
    "api.bsky.app": [
        re.compile(r"^/xrpc/app\.bsky\.feed\.searchPosts$"),
        re.compile(r"^/xrpc/app\.bsky\.actor\.searchActors$"),
        re.compile(r"^/xrpc/app\.bsky\.actor\.getProfile$"),
        re.compile(r"^/xrpc/app\.bsky\.feed\.getAuthorFeed$"),
        re.compile(r"^/xrpc/app\.bsky\.feed\.getPostThread$"),
    ],
}

# mastodon.social publishes the standard public Mastodon API. Account lookup,
# account statuses, tag timelines and trending tags all read without a token.
# Signed out, its search returns accounts and hashtags only, so status search
# is not offered.
MASTO_HOSTS = {
    "mastodon.social": [
        re.compile(r"^/api/v1/accounts/lookup$"),
        re.compile(r"^/api/v1/accounts/[0-9]{1,32}/statuses$"),
        re.compile(r"^/api/v1/timelines/tag/[A-Za-z0-9_]{1,100}$"),
        re.compile(r"^/api/v1/trends/tags$"),
    ],
}

# Tumblr serves every blog as RSS and renders its search page with the result set
# embedded in the React Query dehydrated state. Both are public.
TUMBLR_HOSTS = {
    "www.tumblr.com": [re.compile(r"^/search/[A-Za-z0-9_%+.\-]{1,120}$")],
}
TUMBLR_BLOG_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9\-]{0,63}$")
TUMBLR_RSS_HOST_RE = re.compile(r"^[A-Za-z0-9\-]{1,64}\.tumblr\.com$")

# Dailymotion's public REST API needs no key for video search, channel listing
# and single-video metadata. Playlists need auth and are not offered.
DM_HOSTS = {
    "api.dailymotion.com": [
        re.compile(r"^/videos$"),
        re.compile(r"^/video/[A-Za-z0-9]{1,32}$"),
    ],
}

# Vimeo refuses anonymous search and listing. Its oEmbed endpoint is public and
# is the only thing OJBS reads from it.
VIMEO_HOSTS = {
    "vimeo.com": [re.compile(r"^/api/oembed\.json$")],
}

# YouTube's own web client talks to these endpoints. They are public, need no
# account, and the key below is the one embedded in every youtube.com page. Used
# only for search and related-video listing, the two things no RSS feed covers.
YT_INNERTUBE = "https://www.youtube.com/youtubei/v1"
YT_WEB_KEY = "AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8"
YT_CLIENT_VERSION = "2.20250601.00.00"

SUBREDDIT_RE = re.compile(r"^[A-Za-z0-9_+]{1,64}$")
TIKTOK_USER_RE = re.compile(r"^[A-Za-z0-9_.]{2,32}$")
SORT_VALUES = {"hot", "new", "top", "rising"}
VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_\-]{6,32}$")
CHANNEL_ID_RE = re.compile(r"^UC[A-Za-z0-9_\-]{20,24}$")

# ---------------------------------------------------------------------------
# Small TTL cache
# ---------------------------------------------------------------------------


class TTLCache:
    def __init__(self, ttl: float, max_entries: int) -> None:
        self._ttl = ttl
        self._max = max_entries
        self._data: dict[str, tuple[float, object]] = {}
        self._lock = threading.Lock()

    def get(self, key: str):
        with self._lock:
            hit = self._data.get(key)
            if hit is None:
                return None
            stamp, value = hit
            if time.time() - stamp > self._ttl:
                self._data.pop(key, None)
                return None
            return value

    def put(self, key: str, value) -> None:
        with self._lock:
            if len(self._data) >= self._max:
                # Evict the oldest third; cheap and good enough for a read cache.
                ordered = sorted(self._data.items(), key=lambda kv: kv[1][0])
                for k, _ in ordered[: max(1, len(ordered) // 3)]:
                    self._data.pop(k, None)
            self._data[key] = (time.time(), value)


CACHE = TTLCache(CACHE_TTL, CACHE_MAX_ENTRIES)

# ---------------------------------------------------------------------------
# Rate limiting (fixed window, per client address)
# ---------------------------------------------------------------------------


class RateLimiter:
    def __init__(self, limit: int) -> None:
        self._limit = limit
        self._hits: dict[str, list[int]] = {}
        self._lock = threading.Lock()

    def allow(self, key: str) -> tuple[bool, int]:
        window = int(time.time() // 60)
        with self._lock:
            bucket = self._hits.setdefault(key, [window, 0])
            if bucket[0] != window:
                bucket[0], bucket[1] = window, 0
            if bucket[1] >= self._limit:
                return False, 0
            bucket[1] += 1
            return True, self._limit - bucket[1]


LIMITER = RateLimiter(RATE_LIMIT_PER_MIN)

# ---------------------------------------------------------------------------
# Upstream fetch
# ---------------------------------------------------------------------------


class UpstreamError(Exception):
    def __init__(self, message: str, status: int = 502, upstream: int | None = None) -> None:
        super().__init__(message)
        self.status = status
        self.upstream = upstream


def fetch(url: str, accept: str = "*/*") -> tuple[int, bytes, dict[str, str]]:
    """Fetch an allowlisted URL. Returns (status, body, headers)."""
    if len(url) > 2048:
        raise UpstreamError("URL too long", 400)

    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https":
        raise UpstreamError("Only https upstreams are permitted", 400)

    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": accept,
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip",
        },
        method="GET",
    )

    try:
        with urllib.request.urlopen(request, timeout=UPSTREAM_TIMEOUT, context=_SSL_CTX) as response:
            status = response.status
            headers = {k.lower(): v for k, v in response.headers.items()}
            raw = response.read(MAX_UPSTREAM_BYTES + 1)
    except urllib.error.HTTPError as exc:
        status = exc.code
        headers = {k.lower(): v for k, v in exc.headers.items()} if exc.headers else {}
        try:
            raw = exc.read(MAX_UPSTREAM_BYTES)
        except Exception:
            raw = b""
    except (urllib.error.URLError, socket.timeout, TimeoutError, ssl.SSLError, OSError) as exc:
        raise UpstreamError(f"Upstream unreachable: {type(exc).__name__}", 504) from exc

    if len(raw) > MAX_UPSTREAM_BYTES:
        raise UpstreamError("Upstream response exceeded the size cap", 502)

    if headers.get("content-encoding", "").lower() == "gzip":
        try:
            raw = gzip.decompress(raw)
        except OSError:
            raise UpstreamError("Upstream sent malformed gzip", 502)

    return status, raw, headers


def check_host(url: str, table: dict[str, list]) -> str:
    parsed = urllib.parse.urlsplit(url)
    host = (parsed.hostname or "").lower()
    patterns = table.get(host)
    if patterns is None:
        raise UpstreamError(f"Host not allowlisted: {host}", 403)
    if not any(p.match(parsed.path) for p in patterns):
        raise UpstreamError(f"Path not allowlisted: {parsed.path}", 403)
    return host


# ---------------------------------------------------------------------------
# YouTube innertube
#
# Search and related-video listing have no RSS equivalent and no anonymous REST
# API, so the web client's own endpoint is used. The URL is built here from a
# literal plus one of two endpoint names checked against a set -- no part of it
# comes from the caller, so this cannot be pointed at another host.
# ---------------------------------------------------------------------------

YT_ENDPOINTS = {"search", "next", "browse", "navigation/resolve_url"}


def fetch_innertube(endpoint: str, payload: dict) -> dict:
    if endpoint not in YT_ENDPOINTS:
        raise UpstreamError("Unsupported innertube endpoint", 400)

    url = f"{YT_INNERTUBE}/{endpoint}?key={YT_WEB_KEY}&prettyPrint=false"
    body = json.dumps(payload).encode("utf-8")

    request = urllib.request.Request(
        url,
        data=body,
        method="POST",
        headers={
            "User-Agent": USER_AGENT,
            "Content-Type": "application/json",
            "Accept": "*/*",
            "Accept-Language": "en-US,en;q=0.9",
            "Accept-Encoding": "gzip",
            "Origin": "https://www.youtube.com",
            "Referer": "https://www.youtube.com/",
            "X-YouTube-Client-Name": "1",
            "X-YouTube-Client-Version": YT_CLIENT_VERSION,
        },
    )

    try:
        with urllib.request.urlopen(request, timeout=UPSTREAM_TIMEOUT, context=_SSL_CTX) as response:
            raw = response.read(MAX_UPSTREAM_BYTES + 1)
            headers = {k.lower(): v for k, v in response.headers.items()}
    except urllib.error.HTTPError as exc:
        raise UpstreamError("YouTube refused the search request", 424, exc.code) from exc
    except (urllib.error.URLError, socket.timeout, TimeoutError, ssl.SSLError, OSError) as exc:
        raise UpstreamError(f"YouTube unreachable: {type(exc).__name__}", 504) from exc

    if len(raw) > MAX_UPSTREAM_BYTES:
        raise UpstreamError("YouTube response exceeded the size cap", 502)

    if headers.get("content-encoding", "").lower() == "gzip":
        try:
            raw = gzip.decompress(raw)
        except OSError:
            raise UpstreamError("YouTube sent malformed gzip", 502)

    try:
        return json.loads(raw)
    except (ValueError, UnicodeDecodeError) as exc:
        raise UpstreamError("YouTube returned unparseable JSON", 502) from exc


def _runs_text(node) -> str:
    if not isinstance(node, dict):
        return ""
    if isinstance(node.get("simpleText"), str):
        return node["simpleText"]
    return "".join(part.get("text", "") for part in node.get("runs", []) if isinstance(part, dict))


# The three shapes YouTube uses for a video tile, depending on the surface.
VIDEO_RENDERER_KEYS = ("videoRenderer", "compactVideoRenderer", "endScreenVideoRenderer")


def _collect_videos(node, found: dict, depth: int = 0) -> None:
    if depth > 18 or len(found) >= 60:
        return
    if isinstance(node, dict):
        for key in VIDEO_RENDERER_KEYS:
            renderer = node.get(key)
            if not isinstance(renderer, dict):
                continue
            video_id = renderer.get("videoId")
            title = _runs_text(renderer.get("title"))
            if not video_id or not title or video_id in found:
                continue
            byline = (
                renderer.get("longBylineText")
                or renderer.get("shortBylineText")
                or renderer.get("ownerText")
                or {}
            )
            thumbnails = (renderer.get("thumbnail", {}) or {}).get("thumbnails") or []
            found[video_id] = {
                "id": video_id,
                "title": title[:200],
                "channel": _runs_text(byline)[:80],
                "length": _runs_text(renderer.get("lengthText"))[:20],
                "views": _runs_text(renderer.get("viewCountText"))[:40],
                "published": _runs_text(renderer.get("publishedTimeText"))[:40],
                "thumbnail": thumbnails[-1].get("url", "") if thumbnails else "",
            }
        for value in node.values():
            _collect_videos(value, found, depth + 1)
    elif isinstance(node, list):
        for value in node:
            _collect_videos(value, found, depth + 1)


def yt_search(query: str) -> dict:
    payload = {
        "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
        "query": query,
        # EgIQAQ%3D%3D is the "Videos" filter, so results are always playable here.
        "params": "EgIQAQ%3D%3D",
    }
    document = fetch_innertube("search", payload)
    found: dict = {}
    _collect_tiles(document, found)
    return {"ok": True, "query": query, "source": "youtube-innertube", "items": list(found.values())}


def _deep_thumbnail(node) -> str:
    """Find the largest thumbnail url anywhere in a tile payload."""
    best = ""
    stack = [node]
    seen = 0
    while stack and seen < 4000:
        seen += 1
        current = stack.pop()
        if isinstance(current, dict):
            thumbs = current.get("thumbnails")
            if isinstance(thumbs, list) and thumbs:
                url = thumbs[-1].get("url") if isinstance(thumbs[-1], dict) else None
                if isinstance(url, str) and url.startswith("https://"):
                    best = url
            stack.extend(current.values())
        elif isinstance(current, list):
            stack.extend(current)
    return best


def _lockup_video(renderer: dict):
    """The newer lockupViewModel tile used by channel and playlist surfaces."""
    content_id = renderer.get("contentId")
    if not isinstance(content_id, str) or not re.match(r"^[A-Za-z0-9_-]{11}$", content_id):
        return None
    metadata = (renderer.get("metadata") or {}).get("lockupMetadataViewModel") or {}
    title_node = metadata.get("title") or {}
    title = title_node.get("content") if isinstance(title_node.get("content"), str) else _runs_text(title_node)
    if not title:
        return None
    rows = ((metadata.get("metadata") or {}).get("contentMetadataViewModel") or {}).get("metadataRows") or []
    parts = []
    for row in rows:
        for part in row.get("metadataParts") or []:
            text = (part.get("text") or {}).get("content")
            if isinstance(text, str) and text:
                parts.append(text)
    return {
        "id": content_id,
        "title": title[:200],
        "channel": parts[0][:80] if parts else "",
        "views": parts[1][:40] if len(parts) > 1 else "",
        "published": parts[2][:40] if len(parts) > 2 else "",
        "length": "",
        "thumbnail": _deep_thumbnail(renderer),
    }


def _shorts_video(renderer: dict):
    """shortsLockupViewModel, used by the Shorts shelf and Shorts search."""
    command = ((renderer.get("onTap") or {}).get("innertubeCommand") or {})
    endpoint = command.get("reelWatchEndpoint") or {}
    video_id = endpoint.get("videoId")
    if not isinstance(video_id, str) or not re.match(r"^[A-Za-z0-9_-]{11}$", video_id):
        return None
    overlay = renderer.get("overlayMetadata") or {}
    title = (overlay.get("primaryText") or {}).get("content") or ""
    secondary = (overlay.get("secondaryText") or {}).get("content") or ""
    if not title:
        return None
    return {
        "id": video_id,
        "title": str(title)[:200],
        "channel": str(secondary)[:80],
        "views": "",
        "published": "",
        "length": "",
        "thumbnail": _deep_thumbnail(renderer),
    }


def _collect_tiles(node, found: dict, depth: int = 0) -> None:
    """Collect every video tile shape YouTube currently uses, deduplicated by id."""
    if depth > 22 or len(found) >= 120:
        return
    if isinstance(node, dict):
        for key in VIDEO_RENDERER_KEYS:
            renderer = node.get(key)
            if isinstance(renderer, dict):
                _add_renderer(renderer, found)
        lockup = node.get("lockupViewModel")
        if isinstance(lockup, dict) and lockup.get("contentType", "").endswith("VIDEO"):
            item = _lockup_video(lockup)
            if item and item["id"] not in found:
                found[item["id"]] = item
        shorts = node.get("shortsLockupViewModel")
        if isinstance(shorts, dict):
            item = _shorts_video(shorts)
            if item and item["id"] not in found:
                found[item["id"]] = item
        for value in node.values():
            _collect_tiles(value, found, depth + 1)
    elif isinstance(node, list):
        for value in node:
            _collect_tiles(value, found, depth + 1)


def _add_renderer(renderer: dict, found: dict) -> None:
    video_id = renderer.get("videoId")
    title = _runs_text(renderer.get("title"))
    if not video_id or not title or video_id in found:
        return
    byline = (
        renderer.get("longBylineText")
        or renderer.get("shortBylineText")
        or renderer.get("ownerText")
        or {}
    )
    found[video_id] = {
        "id": video_id,
        "title": title[:200],
        "channel": _runs_text(byline)[:80],
        "length": _runs_text(renderer.get("lengthText"))[:20],
        "views": _runs_text(renderer.get("viewCountText"))[:40],
        "published": _runs_text(renderer.get("publishedTimeText"))[:40],
        "thumbnail": _deep_thumbnail(renderer),
    }


# Topics used to build the Discover page. A personalised home feed needs an
# account, which OJBS does not have, so Discover states plainly what it is:
# fresh uploads on a spread of subjects, gathered from public search.
DISCOVER_TOPICS = (
    "music",
    "documentary",
    "technology",
    "science",
    "gaming",
    "cooking",
)


def yt_discover() -> dict:
    from concurrent.futures import ThreadPoolExecutor

    found: dict = {}

    def one(topic: str):
        try:
            return yt_search(topic)["items"]
        except UpstreamError:
            return []

    with ThreadPoolExecutor(max_workers=4) as pool:
        for items in pool.map(one, DISCOVER_TOPICS):
            for item in items:
                found.setdefault(item["id"], item)

    return {"ok": True, "source": "youtube-innertube", "topics": list(DISCOVER_TOPICS), "items": list(found.values())}


def yt_shorts(query: str = "") -> dict:
    if query:
        payload = {
            "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
            "query": query,
            # EgIYAQ%3D%3D selects the Shorts filter.
            "params": "EgIYAQ%3D%3D",
        }
        document = fetch_innertube("search", payload)
    else:
        # No Shorts home feed exists without a session, so the default shelf is a
        # broad public Shorts search rather than a fabricated recommendation list.
        payload = {
            "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
            "query": "shorts",
            "params": "EgIYAQ%3D%3D",
        }
        document = fetch_innertube("search", payload)

    found: dict = {}
    _collect_tiles(document, found)
    return {"ok": True, "query": query, "source": "youtube-innertube", "items": list(found.values())}


def resolve_channel_id(handle: str) -> str:
    """Turn @handle or c/name into a UC channel id using the public channel page."""
    key = "yt:chan:" + handle.lower()
    cached = CACHE.get(key)
    if cached:
        return cached

    for candidate in (handle, handle.lstrip("@")):
        if re.match(r"^UC[A-Za-z0-9_-]{20,24}$", candidate):
            return candidate

    # Innertube's own URL resolver turns any channel URL into its browse id.
    try:
        document = fetch_innertube(
            "navigation/resolve_url",
            {
                "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
                "url": "https://www.youtube.com/" + handle.lstrip("/"),
            },
        )
        endpoint = ((document.get("endpoint") or {}).get("browseEndpoint") or {})
        browse_id = endpoint.get("browseId") or ""
        if re.match(r"^UC[A-Za-z0-9_-]{20,24}$", browse_id):
            CACHE.put(key, browse_id)
            return browse_id
    except UpstreamError:
        pass

    # Fallback: the public channel page names its own id.
    path = "/" + handle.lstrip("/")
    url = "https://www.youtube.com" + path
    try:
        check_host(url, CHANNEL_HOSTS)
        status, body, _headers = fetch(url, accept="text/html")
    except UpstreamError:
        return ""
    if status != 200:
        return ""

    match = re.search(r'"channelId":"(UC[A-Za-z0-9_-]{20,24})"', body.decode("utf-8", "ignore"))
    if not match:
        return ""
    CACHE.put(key, match.group(1))
    return match.group(1)


def _read_json_string(text: str, start: int) -> tuple[str, int]:
    """Read a JSON string body that begins immediately after its opening quote."""
    backslash = chr(92)
    index = start
    kept = []
    while index < len(text):
        char = text[index]
        if char == backslash:
            kept.append(text[index:index + 2])
            index += 2
            continue
        if char == '"':
            break
        kept.append(char)
        index += 1
    raw = "".join(kept)
    try:
        return json.loads('"' + raw + '"'), index + 1
    except ValueError:
        return raw, index + 1


def _json_field(text: str, key: str) -> str:
    """Read a string or a bare number field out of an embedded JSON blob."""
    quoted = '"' + key + '":"'
    at = text.find(quoted)
    if at >= 0:
        return _read_json_string(text, at + len(quoted))[0]

    bare = '"' + key + '":'
    at = text.find(bare)
    if at < 0:
        return ""
    index = at + len(bare)
    start = index
    while index < len(text) and (text[index].isdigit() or text[index] == "."):
        index += 1
    return text[start:index]


def _json_flag(text: str, key: str):
    marker = '"' + key + '":'
    at = text.find(marker)
    if at < 0:
        return None
    return text[at + len(marker):at + len(marker) + 5].startswith("true")


def tiktok_profile(html: str) -> dict:
    """Pull the public profile and the recent-video list out of a creator embed.

    The embed page is server-rendered HTML with a JSON blob in it. Parsing the
    blob as a whole is fragile because TikTok changes the wrapper; reading the
    handful of keys OJBS actually shows survives those changes.
    """
    videos = []
    seen = set()

    start = html.find('"videoList":[')
    region = html[start:start + 60000] if start >= 0 else ""
    for match in re.finditer(r'"id":"(\d{15,25})"', region):
        video_id = match.group(1)
        if video_id in seen:
            continue
        seen.add(video_id)
        caption = ""
        desc_at = region.find('"desc":"', match.end())
        if 0 <= desc_at < match.end() + 400:
            caption = _read_json_string(region, desc_at + len('"desc":"'))[0]
        videos.append({"id": video_id, "caption": caption[:280]})

    # The sliced region can start mid-list, so sweep the whole document for ids
    # the slice missed. Order is preserved because the sweep only appends.
    for match in re.finditer(r'"id":"(\d{15,25})"', html):
        video_id = match.group(1)
        if video_id not in seen:
            seen.add(video_id)
            videos.append({"id": video_id, "caption": ""})

    if not videos:
        # Fall back to ids anywhere in the document; captions are optional.
        for match in re.finditer(r'"id":"(\d{15,25})"', html):
            video_id = match.group(1)
            if video_id not in seen:
                seen.add(video_id)
                videos.append({"id": video_id, "caption": ""})

    return {
        "videos": videos[:40],
        "handle": _json_field(html, "uniqueId"),
        "nickname": _json_field(html, "nickname"),
        "signature": _json_field(html, "signature"),
        "followers": _json_field(html, "followerCount"),
        "hearts": _json_field(html, "heartCount"),
        "following": _json_field(html, "followingCount"),
        "avatar": _json_field(html, "avatarThumbUrl"),
        "verified": _json_flag(html, "verified"),
        "private": _json_flag(html, "privateAccount"),
    }


def yt_suggest(query: str) -> dict:
    """Autocomplete suggestions for the YouTube search box.

    The firefox client returns plain JSON: [query, [suggestion, ...]]. Other
    clients wrap the same data in a JSONP call, which would only need stripping.
    """
    url = (
        "https://suggestqueries.google.com/complete/search"
        "?client=firefox&ds=yt&q=" + urllib.parse.quote(query, safe="")
    )
    check_host(url, SUGGEST_HOSTS)
    status, body, _headers = fetch(url, accept="application/json")
    if status != 200:
        raise UpstreamError("YouTube suggestions are unavailable.", 424)

    try:
        payload = json.loads(body.decode("utf-8", "ignore"))
    except ValueError:
        raise UpstreamError("YouTube sent something that was not suggestions.", 502)

    raw = payload[1] if isinstance(payload, list) and len(payload) > 1 else []
    items = [item for item in raw if isinstance(item, str) and item.strip()][:10]
    return {"ok": True, "query": query, "source": "youtube-suggest", "items": items}


# ---------------------------------------------------------------------------
# Bluesky
# ---------------------------------------------------------------------------
BSKY_RPC = "https://api.bsky.app/xrpc/"
BSKY_HANDLE_RE = re.compile(r"^[A-Za-z0-9][A-Za-z0-9.\-]{1,80}$")
_HTML_TAG_RE = re.compile(r"<[^>]{0,400}>")
_HTML_BR_RE = re.compile(r"<br\s*/?>|</p\s*>", re.I)
_HTML_IMG_RE = re.compile(r'<img[^>]{0,300}?src="([^"]{1,500})"', re.I)


def strip_html(value: str) -> str:
    """Turn an upstream HTML fragment into plain text.

    Block breaks become newlines before tags are dropped, and entities are
    unescaped last so a literal &lt;b&gt; stays visible as text.
    """
    text = _HTML_BR_RE.sub("\n", value or "")
    text = _HTML_TAG_RE.sub("", text)
    text = html.unescape(text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def html_images(value: str, limit: int = 4) -> list:
    found = []
    for match in _HTML_IMG_RE.finditer(value or ""):
        src = html.unescape(match.group(1))
        if src.startswith("https://") and src not in found:
            found.append(src)
        if len(found) >= limit:
            break
    return found


def _bsky_get(method: str, params: dict, label: str) -> dict:
    url = BSKY_RPC + method + "?" + urllib.parse.urlencode(params)
    check_host(url, BSKY_HOSTS)
    status, raw, _ = fetch(url, accept="application/json")
    if status != 200:
        raise UpstreamError(label + " is unavailable right now.",
                            424 if status < 500 else 502, upstream=status)
    try:
        payload = json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise UpstreamError("Bluesky returned a non-JSON response.", 502, upstream=status)
    return payload if isinstance(payload, dict) else {}


def bsky_post(post: dict) -> dict:
    """Flatten one app.bsky.feed.defs#postView into the shape the client draws."""
    record = post.get("record") or {}
    author = post.get("author") or {}
    handle = author.get("handle") or ""
    embed = post.get("embed") or {}
    kind = embed.get("$type") or ""
    image = ""
    video = ""
    if kind == "app.bsky.embed.images#view":
        images = embed.get("images") or []
        if images:
            image = images[0].get("thumb") or images[0].get("fullsize") or ""
    elif kind == "app.bsky.embed.video#view":
        video = embed.get("playlist") or ""
        image = embed.get("thumbnail") or ""
    elif kind == "app.bsky.embed.external#view":
        image = (embed.get("external") or {}).get("thumb") or ""
    rkey = (post.get("uri") or "").rsplit("/", 1)[-1]
    return {
        "id": rkey,
        "url": ("https://bsky.app/profile/" + handle + "/post/" + rkey) if handle and rkey else "",
        "text": (record.get("text") or "")[:900],
        "author": author.get("displayName") or handle,
        "handle": handle,
        "avatar": author.get("avatar") or "",
        "createdAt": record.get("createdAt") or post.get("indexedAt") or "",
        "likes": post.get("likeCount") or 0,
        "reposts": post.get("repostCount") or 0,
        "replies": post.get("replyCount") or 0,
        "image": image,
        "video": video,
        "embedType": kind,
    }


def bsky_search(query: str) -> dict:
    payload = _bsky_get("app.bsky.feed.searchPosts", {"q": query, "limit": 30},
                        "Bluesky search")
    items = [bsky_post(row) for row in (payload.get("posts") or []) if isinstance(row, dict)]
    return {"ok": True, "query": query, "source": "bluesky-appview", "items": items}


def bsky_people(query: str) -> dict:
    payload = _bsky_get("app.bsky.actor.searchActors", {"q": query, "limit": 12},
                        "Bluesky people search")
    actors = []
    for row in payload.get("actors") or []:
        handle = row.get("handle") or ""
        if not handle:
            continue
        actors.append({
            "handle": handle,
            "name": row.get("displayName") or handle,
            "avatar": row.get("avatar") or "",
            "description": (row.get("description") or "")[:280],
            "url": "https://bsky.app/profile/" + handle,
        })
    return {"ok": True, "query": query, "source": "bluesky-appview", "actors": actors}


def bsky_profile(handle: str) -> dict:
    row = _bsky_get("app.bsky.actor.getProfile", {"actor": handle}, "That Bluesky profile")
    handle = row.get("handle") or handle
    return {
        "ok": True,
        "handle": handle,
        "name": row.get("displayName") or handle,
        "description": row.get("description") or "",
        "avatar": row.get("avatar") or "",
        "banner": row.get("banner") or "",
        "followers": row.get("followersCount") or 0,
        "follows": row.get("followsCount") or 0,
        "posts": row.get("postsCount") or 0,
        "url": "https://bsky.app/profile/" + handle,
        "source": "bluesky-appview",
    }


def bsky_feed(handle: str) -> dict:
    payload = _bsky_get("app.bsky.feed.getAuthorFeed", {"actor": handle, "limit": 30},
                        "That Bluesky feed")
    items = []
    for entry in payload.get("feed") or []:
        post = entry.get("post") if isinstance(entry, dict) else None
        if isinstance(post, dict):
            items.append(bsky_post(post))
    return {"ok": True, "actor": handle, "source": "bluesky-appview", "items": items}


BSKY_RKEY_RE = re.compile(r"^[A-Za-z0-9._~\-]{1,200}$")


def bsky_hashtags(record: dict, text: str) -> list:
    """The tags the author actually typed.

    Facets carry them when the client sent rich-text features; the regex
    covers posts written without them. Nothing is inferred or invented.
    """
    tags = []
    for facet in record.get("facets") or []:
        for feature in (facet or {}).get("features") or []:
            if (feature or {}).get("$type") == "app.bsky.richtext.facet#tag":
                tag = (feature.get("tag") or "").strip().lower()
                if tag and tag not in tags:
                    tags.append(tag)
    if not tags:
        for word in re.findall(r"#([\w\u00c0-\u024f]{2,40})", text or ""):
            tag = word.lower()
            if tag not in tags:
                tags.append(tag)
    return tags[:4]


def bsky_thread(handle: str, rkey: str) -> dict:
    """One post by handle and record key, with its author and reply context.

    getPostThread takes an AT-URI. The AppView resolves a handle in place of
    the DID - measured, both forms answer 200 with identical payloads - which
    is what lets a card link here without carrying a DID around.
    """
    uri = "at://" + handle + "/app.bsky.feed.post/" + rkey
    url = BSKY_RPC + "app.bsky.feed.getPostThread?" + urllib.parse.urlencode(
        {"uri": uri, "depth": 0, "parentHeight": 1})
    check_host(url, BSKY_HOSTS)
    status, raw, _ = fetch(url, accept="application/json")

    # A 400 here means the record is gone, not that the service is down, so it
    # is reported as missing rather than as an outage.
    if status == 400:
        raise UpstreamError("That post is not available. It may have been deleted, "
                            "hidden, or the link may be wrong.", 404, upstream=status)
    if status != 200:
        raise UpstreamError("That Bluesky post is unavailable right now.",
                            424 if status < 500 else 502, upstream=status)
    try:
        payload = json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise UpstreamError("Bluesky returned a non-JSON response.", 502, upstream=status)

    thread = payload.get("thread") or {}
    kind = thread.get("$type") or ""
    if kind.endswith("#notFoundPost"):
        raise UpstreamError("That post is not available. It was deleted or hidden.",
                            404, upstream=200)
    if kind.endswith("#blockedPost"):
        raise UpstreamError("That post is not readable without an account.", 403, upstream=200)

    post = thread.get("post")
    if not isinstance(post, dict):
        raise UpstreamError("Bluesky did not return that post.", 502, upstream=200)

    item = bsky_post(post)
    item["hashtags"] = bsky_hashtags(post.get("record") or {}, item["text"])

    parent = thread.get("parent") or {}
    context = bsky_post(parent["post"]) if isinstance(parent.get("post"), dict) else None

    return {"ok": True, "source": "bluesky-appview", "post": item, "parent": context}


# ---------------------------------------------------------------------------
# Mastodon (mastodon.social public API)
# ---------------------------------------------------------------------------
MASTO_BASE = "https://mastodon.social"
MASTO_ACCT_RE = re.compile(r"^[A-Za-z0-9_]{1,40}(@[A-Za-z0-9.\-]{2,80})?$")
MASTO_TAG_RE = re.compile(r"^[A-Za-z0-9_]{1,100}$")


def _masto_get(path: str, params: dict | None, label: str):
    url = MASTO_BASE + path + ("?" + urllib.parse.urlencode(params) if params else "")
    check_host(url, MASTO_HOSTS)
    status, raw, _ = fetch(url, accept="application/json")
    if status != 200:
        raise UpstreamError(label + " is unavailable right now.",
                            424 if status < 500 else 502, upstream=status)
    try:
        return json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise UpstreamError("Mastodon returned a non-JSON response.", 502, upstream=status)


def masto_status(row: dict) -> dict:
    account = row.get("account") or {}
    media = row.get("media_attachments") or []
    first = media[0] if media and isinstance(media[0], dict) else {}
    return {
        "id": str(row.get("id") or ""),
        "url": row.get("url") or "",
        "text": strip_html(row.get("content") or "")[:900],
        "createdAt": row.get("created_at") or "",
        "author": account.get("display_name") or account.get("acct") or "",
        "acct": account.get("acct") or "",
        "avatar": account.get("avatar") or "",
        "sensitive": bool(row.get("sensitive")),
        "image": first.get("preview_url") or first.get("url") or "",
        "media": [{"type": m.get("type") or "", "url": m.get("url") or "",
                   "preview": m.get("preview_url") or ""}
                  for m in media[:4] if isinstance(m, dict)],
        "replies": row.get("replies_count") or 0,
        "reblogs": row.get("reblogs_count") or 0,
        "favourites": row.get("favourites_count") or 0,
    }


def masto_tag(tag: str) -> dict:
    rows = _masto_get("/api/v1/timelines/tag/" + tag, {"limit": 24}, "That hashtag")
    items = [masto_status(r) for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    return {"ok": True, "tag": tag, "source": "mastodon-public-api", "items": items}


def masto_trends() -> dict:
    rows = _masto_get("/api/v1/trends/tags", {"limit": 12}, "Mastodon trends")
    tags = []
    for row in rows if isinstance(rows, list) else []:
        if not isinstance(row, dict):
            continue
        history = row.get("history") or []
        uses = history[0].get("uses") if history and isinstance(history[0], dict) else 0
        tags.append({
            "name": row.get("name") or "",
            "url": row.get("url") or "",
            "uses": uses or 0,
        })
    return {"ok": True, "source": "mastodon-public-api", "tags": tags}


def masto_account(acct: str) -> dict:
    row = _masto_get("/api/v1/accounts/lookup", {"acct": acct}, "That Mastodon account")
    if not isinstance(row, dict):
        raise UpstreamError("That Mastodon account was not found.", 424)
    return {
        "ok": True,
        "id": str(row.get("id") or ""),
        "acct": row.get("acct") or acct,
        "name": row.get("display_name") or row.get("acct") or acct,
        "avatar": row.get("avatar") or "",
        "header": row.get("header") or "",
        "note": strip_html(row.get("note") or "")[:600],
        "followers": row.get("followers_count") or 0,
        "following": row.get("following_count") or 0,
        "statuses": row.get("statuses_count") or 0,
        "bot": bool(row.get("bot")),
        "url": row.get("url") or "",
        "source": "mastodon-public-api",
    }


def masto_account_statuses(account_id: str) -> dict:
    rows = _masto_get("/api/v1/accounts/" + account_id + "/statuses",
                      {"limit": 20, "exclude_replies": "false"}, "That Mastodon timeline")
    items = [masto_status(r) for r in rows if isinstance(r, dict)] if isinstance(rows, list) else []
    return {"ok": True, "account": account_id, "source": "mastodon-public-api", "items": items}


# ---------------------------------------------------------------------------
# Tumblr
# ---------------------------------------------------------------------------
def _json_after(text: str, needle: str, limit: int = 4) -> list:
    """Decode the JSON value that starts right after each needle occurrence.

    The search page ships its results inside a dehydrated query cache, so the
    only stable handle is a key name followed by a value. raw_decode is used
    rather than a regex because the payload is nested and full of escapes.
    """
    decoder = json.JSONDecoder()
    found = []
    index = 0
    while len(found) < limit:
        hit = text.find(needle, index)
        if hit < 0:
            break
        start = hit + len(needle)
        while start < len(text) and text[start] in " \t\r\n":
            start += 1
        try:
            value, _end = decoder.raw_decode(text, start)
        except ValueError:
            index = start + 1
            continue
        found.append(value)
        index = start + 1
    return found


def _tumblr_blocks(content) -> tuple:
    """Pull plain text and image URLs out of an NPF content block list."""
    texts = []
    images = []
    for block in content if isinstance(content, list) else []:
        if not isinstance(block, dict):
            continue
        if block.get("type") == "text" and isinstance(block.get("text"), str):
            texts.append(block["text"])
        elif block.get("type") in ("image", "video"):
            for media in block.get("media") or []:
                if isinstance(media, dict):
                    url = media.get("url") or ""
                    if url.startswith("https://") and url not in images:
                        images.append(url)
    return "\n".join(texts).strip(), images


def tumblr_post(item: dict):
    if not isinstance(item, dict) or not item.get("blogName"):
        return None
    blog = item.get("blog") or {}
    avatar = ""
    for size in blog.get("avatar") or []:
        if isinstance(size, dict) and size.get("url"):
            avatar = size["url"]
            break
    body, images = _tumblr_blocks(item.get("content"))
    summary = strip_html(item.get("summary") or "")
    tags = [t for t in (item.get("tags") or []) if isinstance(t, str)][:8]
    return {
        "id": str(item.get("id") or item.get("idString") or ""),
        "url": item.get("postUrl") or item.get("shortUrl") or blog.get("url") or "",
        "blog": item.get("blogName") or "",
        "blogTitle": blog.get("title") or item.get("blogName") or "",
        "avatar": avatar,
        "title": summary[:200],
        "text": (summary or body)[:900],
        "image": images[0] if images else "",
        "images": images[:4],
        "tags": tags,
        "date": item.get("date") or "",
        "timestamp": item.get("timestamp") or 0,
        "notes": item.get("noteCount") or 0,
        "type": item.get("originalType") or item.get("type") or "",
    }


def tumblr_search(tag: str) -> dict:
    url = "https://www.tumblr.com/search/" + urllib.parse.quote(tag, safe="")
    check_host(url, TUMBLR_HOSTS)
    status, raw, _ = fetch(url, accept="text/html,application/xhtml+xml")
    if status != 200:
        raise UpstreamError("Tumblr search is unavailable right now.",
                            424 if status < 500 else 502, upstream=status)
    page = raw.decode("utf-8", "ignore")
    items = []
    seen = set()
    for blob in _json_after(page, '"pages":', 4):
        for page_obj in blob if isinstance(blob, list) else []:
            if not isinstance(page_obj, dict):
                continue
            for row in page_obj.get("items") or []:
                post = tumblr_post(row)
                if post and post["url"] and post["id"] not in seen:
                    seen.add(post["id"])
                    items.append(post)
    return {"ok": True, "tag": tag, "source": "tumblr-search", "items": items[:30]}


def tumblr_blog(blog: str) -> dict:
    if not TUMBLR_BLOG_RE.match(blog):
        raise UpstreamError("Blog names use letters, digits and hyphens only.", 400)
    url = "https://" + blog + ".tumblr.com/rss"
    host = urllib.parse.urlsplit(url).hostname or ""
    if not TUMBLR_RSS_HOST_RE.match(host):
        raise UpstreamError("Host not allowlisted: " + host, 403)
    status, raw, _ = fetch(url, accept="application/rss+xml,application/xml;q=0.9")
    if status != 200:
        raise UpstreamError("That Tumblr blog is unavailable.",
                            424 if status < 500 else 502, upstream=status)
    try:
        root = ET.fromstring(raw)
    except ET.ParseError:
        raise UpstreamError("Tumblr returned malformed XML.", 502)
    items = []
    for node in root.iter("item"):
        description = node.findtext("description") or ""
        images = html_images(description)
        link = (node.findtext("link") or "").strip()
        title = (node.findtext("title") or "").strip()
        items.append({
            "id": link or title,
            "url": link,
            "blog": blog,
            "blogTitle": blog,
            "avatar": "",
            "title": title[:200],
            "text": strip_html(description)[:900],
            "image": images[0] if images else "",
            "images": images,
            "tags": [c.text.strip() for c in node.findall("category")
                     if c.text and c.text.strip()][:8],
            "date": (node.findtext("pubDate") or "").strip(),
            "timestamp": 0,
            "notes": 0,
            "type": "rss",
        })
    return {"ok": True, "blog": blog, "url": "https://" + blog + ".tumblr.com",
            "source": "tumblr-rss", "items": items}


# ---------------------------------------------------------------------------
# Dailymotion
# ---------------------------------------------------------------------------
DM_ID_RE = re.compile(r"^[A-Za-z0-9]{1,32}$")
DM_CHANNEL_RE = re.compile(r"^[a-z_]{1,40}$")
DM_FIELDS = ("id,title,thumbnail_480_url,thumbnail_720_url,duration,"
             "owner.screenname,owner.url,views_total,url,created_time")


def dm_video_row(row: dict) -> dict:
    return {
        "id": row.get("id") or "",
        "title": row.get("title") or "",
        "thumbnail": row.get("thumbnail_720_url") or row.get("thumbnail_480_url") or "",
        "duration": row.get("duration") or 0,
        "author": row.get("owner.screenname") or "",
        "authorUrl": row.get("owner.url") or "",
        "views": row.get("views_total") or 0,
        "url": row.get("url") or ("https://www.dailymotion.com/video/" + (row.get("id") or "")),
        "createdAt": row.get("created_time") or 0,
    }


def _dm_get(url: str, label: str) -> dict:
    check_host(url, DM_HOSTS)
    status, raw, _ = fetch(url, accept="application/json")
    if status != 200:
        raise UpstreamError(label + " is unavailable right now.",
                            424 if status < 500 else 502, upstream=status)
    try:
        payload = json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise UpstreamError("Dailymotion returned a non-JSON response.", 502, upstream=status)
    return payload if isinstance(payload, dict) else {}


def dm_search(query: str) -> dict:
    url = "https://api.dailymotion.com/videos?" + urllib.parse.urlencode(
        {"search": query, "limit": 30, "fields": DM_FIELDS})
    payload = _dm_get(url, "Dailymotion search")
    items = [dm_video_row(r) for r in payload.get("list") or [] if isinstance(r, dict)]
    return {"ok": True, "query": query, "source": "dailymotion-public-api", "items": items}


def dm_channel(channel: str) -> dict:
    url = "https://api.dailymotion.com/videos?" + urllib.parse.urlencode(
        {"channel": channel, "limit": 30, "fields": DM_FIELDS})
    payload = _dm_get(url, "That Dailymotion channel")
    items = [dm_video_row(r) for r in payload.get("list") or [] if isinstance(r, dict)]
    return {"ok": True, "channel": channel, "source": "dailymotion-public-api", "items": items}


def dm_video(video_id: str) -> dict:
    url = "https://api.dailymotion.com/video/" + video_id + "?" + urllib.parse.urlencode(
        {"fields": DM_FIELDS + ",description"})
    payload = _dm_get(url, "That Dailymotion video")
    row = dm_video_row(payload)
    row["description"] = (payload.get("description") or "")[:1200]
    row["ok"] = True
    row["source"] = "dailymotion-public-api"
    return row


# ---------------------------------------------------------------------------
# Vimeo
#
# Vimeo refuses anonymous search (api.vimeo.com needs a token and /search answers
# 403) and its channel pages are JavaScript shells, so single-video oEmbed
# metadata is the only reachable surface.
# ---------------------------------------------------------------------------
VIMEO_ID_RE = re.compile(r"^[0-9]{1,20}$")


def vimeo_oembed(url: str) -> dict:
    target = "https://vimeo.com/api/oembed.json?" + urllib.parse.urlencode({"url": url})
    check_host(target, VIMEO_HOSTS)
    status, raw, _ = fetch(target, accept="application/json")
    if status != 200:
        raise UpstreamError("Vimeo did not return metadata for that video.",
                            424 if status < 500 else 502, upstream=status)
    try:
        payload = json.loads(raw.decode("utf-8", "ignore"))
    except json.JSONDecodeError:
        raise UpstreamError("Vimeo returned a non-JSON response.", 502, upstream=status)
    return {
        "ok": True,
        "title": payload.get("title") or "",
        "author": payload.get("author_name") or "",
        "authorUrl": payload.get("author_url") or "",
        "thumbnail": payload.get("thumbnail_url") or "",
        "duration": payload.get("duration") or 0,
        "width": payload.get("width") or 0,
        "height": payload.get("height") or 0,
        "url": url,
        "source": "vimeo-oembed",
        "playback": "handoff",
        "note": "Vimeo offers no anonymous search and its player pages refuse framing, "
                "so this is metadata plus a hand-off to the original video.",
    }


def yt_channel(requested: str) -> dict:
    resolved = requested.strip()
    if not (resolved.startswith("@") or resolved.startswith("UC") or resolved.startswith("c/")):
        resolved = "@" + resolved

    if re.match(r"^UC[A-Za-z0-9_-]{20,24}$", resolved):
        browse_id = resolved
    else:
        browse_id = resolve_channel_id(resolved)
        if not browse_id:
            raise UpstreamError("Could not resolve that channel.", 404)

    payload = {
        "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
        "browseId": browse_id,
        # EgZ2aWRlb3M%3D is the Videos tab.
        "params": "EgZ2aWRlb3M%3D",
    }
    document = fetch_innertube("browse", payload)
    found: dict = {}
    _collect_tiles(document, found)

    title = ""
    header = document.get("header") or {}
    for key in ("pageHeaderViewModel", "c4TabbedHeaderRenderer"):
        node = header.get(key)
        if isinstance(node, dict):
            meta = node.get("metadata") or {}
            node_title = meta.get("contentMetadataViewModel", {}).get("metadataRows", [])
            if node_title:
                first = (node_title[0].get("metadataParts") or [{}])[0]
                title = (first.get("text") or {}).get("content", "") or ""
            if not title:
                title = _runs_text(node.get("title")) or ""

    return {
        "ok": True,
        "channelId": browse_id,
        "channel": resolved,
        "title": title or resolved,
        "source": "youtube-innertube",
        "items": list(found.values()),
    }


PLAYLIST_ID_RE = re.compile(r"^(PL|UU|OL|FL|RD|LL)[A-Za-z0-9_-]{10,60}$")


def yt_playlist(playlist_id: str) -> dict:
    payload = {
        "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
        "browseId": "VL" + playlist_id,
    }
    document = fetch_innertube("browse", payload)
    found: dict = {}
    _collect_tiles(document, found)
    return {
        "ok": True,
        "playlistId": playlist_id,
        "source": "youtube-innertube",
        "items": list(found.values()),
    }


def yt_related(video_id: str) -> dict:
    payload = {
        "context": {"client": {"clientName": "WEB", "clientVersion": YT_CLIENT_VERSION, "hl": "en", "gl": "US"}},
        "videoId": video_id,
    }
    document = fetch_innertube("next", payload)
    found: dict = {}
    _collect_tiles(document, found)
    found.pop(video_id, None)
    return {"ok": True, "videoId": video_id, "source": "youtube-innertube", "items": list(found.values())}


# ---------------------------------------------------------------------------
# Feed parsing
# ---------------------------------------------------------------------------

ATOM = "{http://www.w3.org/2005/Atom}"
YT_NS = "{http://www.youtube.com/xml/schemas/2015}"
MEDIA = "{http://search.yahoo.com/mrss/}"
THUMB = "{http://search.yahoo.com/mrss/}thumbnail"


def _text(node, path: str) -> str:
    found = node.find(path)
    if found is None or found.text is None:
        return ""
    return found.text.strip()


def parse_feed(xml_bytes: bytes) -> dict:
    """Parse Atom or RSS into a normalised feed document."""
    try:
        root = ET.fromstring(xml_bytes)
    except ET.ParseError as exc:
        raise UpstreamError(f"Upstream feed was not valid XML: {exc}", 502) from exc

    kind = root.tag.split("}")[-1]
    if kind == "feed":
        title = _text(root, f"{ATOM}title") or _text(root, "title")
        items = []
        for entry in root.findall(f"{ATOM}entry")[:60]:
            link = ""
            for node in entry.findall(f"{ATOM}link"):
                if node.get("rel") in (None, "alternate"):
                    link = node.get("href", "")
                    break
            video_id = _text(entry, f"{YT_NS}videoId")
            channel_id = _text(entry, f"{YT_NS}channelId")
            thumb = ""
            group = entry.find(f"{MEDIA}group")
            if group is not None:
                node = group.find(THUMB)
                if node is not None:
                    thumb = node.get("url", "")
            if not thumb:
                node = entry.find(THUMB)
                if node is not None:
                    thumb = node.get("url", "")
            author = _text(entry, f"{ATOM}author/{ATOM}name") or _text(entry, "author/name")
            summary = _text(entry, f"{ATOM}content") or _text(entry, f"{ATOM}summary")
            items.append(
                {
                    "id": video_id or _text(entry, f"{ATOM}id"),
                    "videoId": video_id,
                    "channelId": channel_id,
                    "title": _text(entry, f"{ATOM}title"),
                    "link": link,
                    "author": author,
                    "published": _text(entry, f"{ATOM}published") or _text(entry, f"{ATOM}updated"),
                    "thumbnail": thumb,
                    "summary": re.sub(r"<[^>]+>", "", summary)[:600],
                }
            )
        return {"title": title, "items": items, "format": "atom"}

    channel = root.find("channel")
    if channel is None:
        raise UpstreamError("Upstream feed had no channel element", 502)

    def field(node, tag: str) -> str:
        return _text(node, tag)

    items = []
    for entry in channel.findall("item")[:60]:
        summary = field(entry, "description")
        items.append(
            {
                "id": field(entry, "guid") or field(entry, "link"),
                "videoId": "",
                "channelId": "",
                "title": field(entry, "title"),
                "link": field(entry, "link"),
                "author": field(entry, "author") or field(entry, "dc:creator"),
                "published": field(entry, "pubDate"),
                "thumbnail": "",
                "summary": re.sub(r"<[^>]+>", "", summary)[:600],
            }
        )
    return {"title": field(channel, "title"), "items": items, "format": "rss"}


# ---------------------------------------------------------------------------
# Reddit normalisation
# ---------------------------------------------------------------------------


def normalise_reddit(payload) -> dict:
    """Convert a Reddit listing into the same shape as a parsed feed."""
    children = []
    try:
        children = payload["data"]["children"]
    except (KeyError, TypeError):
        raise UpstreamError("Upstream JSON was not a Reddit listing", 502)

    items = []
    for child in children[:60]:
        data = child.get("data", {})
        preview = ""
        try:
            preview = data["preview"]["images"][0]["source"]["url"].replace("&amp;", "&")
        except (KeyError, IndexError, TypeError):
            preview = ""
        permalink = data.get("permalink", "")
        items.append(
            {
                "id": data.get("id", ""),
                "videoId": "",
                "channelId": "",
                "title": data.get("title", ""),
                "link": "https://www.reddit.com" + permalink if permalink else data.get("url", ""),
                "author": data.get("author", ""),
                "published": time.strftime(
                    "%Y-%m-%dT%H:%M:%SZ", time.gmtime(data.get("created_utc", 0))
                ),
                "thumbnail": preview,
                "summary": (data.get("selftext") or "")[:600],
                "score": data.get("score", 0),
                "comments": data.get("num_comments", 0),
                "subreddit": data.get("subreddit", ""),
                "external": data.get("url_overridden_by_dest") or data.get("url", ""),
            }
        )
    return {"title": "Reddit", "items": items, "format": "reddit-json"}


# ---------------------------------------------------------------------------
# HTTP handler
# ---------------------------------------------------------------------------

STATIC_TYPES = {
    ".html": "text/html; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".webmanifest": "application/manifest+json",
}


class Handler(BaseHTTPRequestHandler):
    server_version = "OJBS/" + VERSION
    protocol_version = "HTTP/1.1"

    # -- helpers ----------------------------------------------------------

    def _send(self, status: int, body: bytes, content_type: str, extra: dict | None = None) -> None:
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8", {"Cache-Control": "no-store"})

    def fail(self, status: int, message: str, **extra) -> None:
        self.json(status, {"ok": False, "error": message, **extra})

    def log_request(self, code="-", size="-") -> None:
        # The base class logs the raw request line, which contains the query string.
        # A query such as ?sub=... or ?url=... names the exact content a user is
        # looking at, so the query is removed before anything is written.
        path = self.path.split("?", 1)[0]
        sys_stderr(f'{self.address_string()} "{self.command} {path}" {code} -')

    def log_message(self, fmt: str, *args) -> None:  # noqa: A003
        # Deliberately terse, and never fed a request line.
        sys_stderr(f"{self.address_string()} {fmt % args}")

    # -- routing ----------------------------------------------------------

    def do_HEAD(self) -> None:  # noqa: N802
        self.do_GET()

    def do_GET(self) -> None:  # noqa: N802
        parsed = urllib.parse.urlsplit(self.path)
        path = urllib.parse.unquote(parsed.path)
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=False)

        if path.startswith("/api/"):
            allowed, remaining = LIMITER.allow(self.client_address[0])
            if not allowed:
                self.fail(429, "Rate limit reached. Wait a minute and retry.", retryAfter=60)
                return
            try:
                self.route_api(path, query)
            except UpstreamError as exc:
                self.fail(exc.status, str(exc), upstreamStatus=exc.upstream)
            except Exception as exc:  # noqa: BLE001 - surface, never crash the server
                sys_stderr(f"unhandled: {type(exc).__name__}: {exc}")
                self.fail(500, "Internal error handling this request.")
            return

        self.serve_static(path)

    def route_api(self, path: str, query: dict) -> None:
        if path == "/api/health":
            self.json(200, {"ok": True, "service": "ojbs", "version": VERSION, "ts": int(time.time())})
            return
        if path == "/api/oembed":
            self.api_oembed(query)
            return
        if path == "/api/feed":
            self.api_feed(query)
            return
        if path == "/api/reddit":
            self.api_reddit(query)
            return
        if path == "/api/channel":
            self.api_channel(query)
            return
        if path == "/api/yt/search":
            self.api_yt_search(query)
            return
        if path == "/api/yt/related":
            self.api_yt_related(query)
            return
        if path == "/api/tiktok/user":
            self.api_tiktok_user(query)
            return
        if path == "/api/yt/channel":
            self.api_yt_channel(query)
            return
        if path == "/api/yt/playlist":
            self.api_yt_playlist(query)
            return
        if path == "/api/yt/shorts":
            self.api_yt_shorts(query)
            return
        if path == "/api/yt/discover":
            self.api_yt_discover()
            return
        if path == "/api/yt/suggest":
            self.api_yt_suggest(query)
            return
        if path == "/api/bsky/search":
            self.api_bsky_search(query)
            return
        if path == "/api/bsky/people":
            self.api_bsky_people(query)
            return
        if path == "/api/bsky/profile":
            self.api_bsky_profile(query)
            return
        if path == "/api/bsky/feed":
            self.api_bsky_feed(query)
            return
        if path == "/api/bsky/post":
            self.api_bsky_post(query)
            return
        if path == "/api/masto/tag":
            self.api_masto_tag(query)
            return
        if path == "/api/masto/trends":
            self.api_masto_trends()
            return
        if path == "/api/masto/account":
            self.api_masto_account(query)
            return
        if path == "/api/tumblr/search":
            self.api_tumblr_search(query)
            return
        if path == "/api/tumblr/blog":
            self.api_tumblr_blog(query)
            return
        if path == "/api/dm/search":
            self.api_dm_search(query)
            return
        if path == "/api/dm/channel":
            self.api_dm_channel(query)
            return
        if path == "/api/dm/video":
            self.api_dm_video(query)
            return
        if path == "/api/vimeo":
            self.api_vimeo(query)
            return
        if path == "/api/capabilities":
            self.api_capabilities()
            return
        self.fail(404, "Unknown API route.")

    # -- api: youtube search and related ------------------------------------

    def api_yt_search(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()
        if not term:
            self.fail(400, "q is required.")
            return
        if len(term) > 120:
            self.fail(400, "q must be 120 characters or fewer.")
            return

        key = "yt:search:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_search(term)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message, upstream=exc.upstream)
            return

        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_related(self, query: dict) -> None:
        video_id = (query.get("id") or [""])[0].strip()
        if not VIDEO_ID_RE.match(video_id):
            self.fail(400, "id must look like a YouTube video id.")
            return

        key = "yt:related:" + video_id
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_related(video_id)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message, upstream=exc.upstream)
            return

        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_channel(self, query: dict) -> None:
        channel = (query.get("c") or [""])[0].strip()
        if not channel or len(channel) > 80:
            self.fail(400, "c is required.")
            return

        key = "yt:channel:" + channel.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_channel(channel)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message)
            return

        if not result["items"]:
            self.fail(404, "That channel returned no public uploads.")
            return

        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_playlist(self, query: dict) -> None:
        playlist_id = (query.get("id") or [""])[0].strip()
        if not PLAYLIST_ID_RE.match(playlist_id):
            self.fail(400, "id must be a YouTube playlist id.")
            return

        key = "yt:playlist:" + playlist_id
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_playlist(playlist_id)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message)
            return

        if not result["items"]:
            self.fail(404, "That playlist returned no public items.")
            return

        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_shorts(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()[:120]
        key = "yt:shorts:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_shorts(term)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message)
            return

        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_suggest(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()[:120]
        if len(term) < 2:
            self.json(200, {"ok": True, "query": term, "items": []})
            return

        key = "yt:suggest:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_suggest(term)
        except UpstreamError as exc:
            self.fail(exc.status, exc.message)
            return

        # Suggestions are cheap and change slowly enough that a short cache is
        # worth it; the TTL cache default would keep a stale list for minutes.
        CACHE.put(key, result)
        self.json(200, result)

    def api_yt_discover(self) -> None:
        key = "yt:discover"
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        try:
            result = yt_discover()
        except UpstreamError as exc:
            self.fail(exc.status, exc.message)
            return

        CACHE.put(key, result)
        self.json(200, result)

    # -- api: tiktok creator -------------------------------------------------

    def api_tiktok_user(self, query: dict) -> None:
        user = (query.get("user") or [""])[0].strip().lstrip("@")
        if not TIKTOK_USER_RE.match(user):
            self.fail(400, "user must be a TikTok handle.")
            return

        key = "tt:user:" + user.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return

        embed_url = f"https://www.tiktok.com/embed/@{user}"
        try:
            check_host(embed_url, EMBED_HOSTS)
            status, body, _headers = fetch(embed_url, accept="text/html")
        except UpstreamError as exc:
            self.fail(exc.status, str(exc), upstream=exc.upstream)
            return

        if status != 200:
            self.fail(424, "TikTok refused the creator embed for this handle.", upstream=status)
            return

        # oEmbed gives the display name and avatar; the embed page gives the videos.
        profile = {}
        try:
            oembed_url = "https://www.tiktok.com/oembed?url=" + urllib.parse.quote(
                f"https://www.tiktok.com/@{user}", safe=""
            )
            o_status, o_body, _ = fetch(oembed_url, accept="application/json")
            if o_status == 200:
                profile = json.loads(o_body)
        except (UpstreamError, ValueError):
            profile = {}

        # The creator embed is server-rendered HTML that names its own public
        # videos, profile counts and captions, so all of it is parsed here and the
        # front end renders its own grid and player rather than framing the page.
        parsed = tiktok_profile(body.decode("utf-8", "ignore"))

        result = {
            "ok": True,
            "user": parsed["handle"] or user,
            "embedUrl": embed_url,
            "videos": parsed["videos"],
            "nickname": parsed["nickname"],
            "signature": parsed["signature"],
            "followers": parsed["followers"],
            "hearts": parsed["hearts"],
            "following": parsed["following"],
            "avatar": parsed["avatar"],
            "verified": bool(parsed["verified"]),
            "private": bool(parsed["private"]),
            "title": profile.get("title") or parsed["nickname"] or f"@{user}",
            "author": profile.get("author_name") or parsed["nickname"] or f"@{user}",
            "authorUrl": profile.get("author_url") or f"https://www.tiktok.com/@{user}",
            "thumbnail": parsed["avatar"] or profile.get("thumbnail_url") or "",
            "source": "tiktok-embed",
        }
        CACHE.put(key, result)
        self.json(200, result)

    # -- static -----------------------------------------------------------

    def serve_static(self, path: str) -> None:
        if path in ("/", ""):
            path = "/index.html"
        # Reject traversal before touching the filesystem.
        target = os.path.normpath(os.path.join(APP_DIR, path.lstrip("/")))
        if not target.startswith(os.path.abspath(APP_DIR)):
            self.fail(403, "Forbidden.")
            return
        if not os.path.isfile(target):
            # Single-page behaviour: unknown paths fall back to the shell.
            target = os.path.join(APP_DIR, "index.html")
            if not os.path.isfile(target):
                self.fail(404, "Not found.")
                return
        ext = os.path.splitext(target)[1].lower()
        ctype = STATIC_TYPES.get(ext, "application/octet-stream")
        try:
            with open(target, "rb") as fh:
                body = fh.read()
        except OSError:
            self.fail(500, "Could not read asset.")
            return
        # Markup and scripts revalidate so deploys and edits take effect at once.
        # Only immutable binary art gets a long cache.
        cache = "public, max-age=86400" if ext in (".svg", ".png", ".ico", ".woff2") else "no-cache"
        self._send(200, body, ctype, {"Cache-Control": cache})

    # -- api: capabilities -------------------------------------------------

    # -- api: bluesky ------------------------------------------------------
    def api_bsky_search(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()
        if not term:
            self.fail(400, "q is required.")
            return
        if len(term) > 120:
            self.fail(400, "q must be 120 characters or fewer.")
            return
        key = "bsky:search:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = bsky_search(term)
        CACHE.put(key, result)
        self.json(200, result)

    def api_bsky_people(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()
        if not term:
            self.fail(400, "q is required.")
            return
        if len(term) > 120:
            self.fail(400, "q must be 120 characters or fewer.")
            return
        key = "bsky:people:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = bsky_people(term)
        CACHE.put(key, result)
        self.json(200, result)

    def api_bsky_profile(self, query: dict) -> None:
        actor = (query.get("actor") or [""])[0].strip()
        if not BSKY_HANDLE_RE.match(actor):
            self.fail(400, "actor must be a Bluesky handle.")
            return
        key = "bsky:profile:" + actor.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = bsky_profile(actor)
        CACHE.put(key, result)
        self.json(200, result)

    def api_bsky_feed(self, query: dict) -> None:
        actor = (query.get("actor") or [""])[0].strip()
        if not BSKY_HANDLE_RE.match(actor):
            self.fail(400, "actor must be a Bluesky handle.")
            return
        key = "bsky:feed:" + actor.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = bsky_feed(actor)
        CACHE.put(key, result)
        self.json(200, result)
    def api_bsky_post(self, query: dict) -> None:
        actor = (query.get("actor") or [""])[0].strip()
        rkey = (query.get("rkey") or [""])[0].strip()
        if not BSKY_HANDLE_RE.match(actor):
            self.fail(400, "actor must be a Bluesky handle.")
            return
        if not BSKY_RKEY_RE.match(rkey):
            self.fail(400, "rkey must be a Bluesky record key.")
            return
        key = "bsky:post:" + actor.lower() + "/" + rkey
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = bsky_thread(actor, rkey)
        CACHE.put(key, result)
        self.json(200, result)

    # -- api: mastodon -----------------------------------------------------
    def api_masto_tag(self, query: dict) -> None:
        tag = (query.get("tag") or [""])[0].strip().lstrip("#")
        if not MASTO_TAG_RE.match(tag):
            self.fail(400, "tag must be letters, digits or underscores.")
            return
        key = "masto:tag:" + tag.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = masto_tag(tag)
        CACHE.put(key, result)
        self.json(200, result)

    def api_masto_trends(self) -> None:
        cached = CACHE.get("masto:trends")
        if cached is not None:
            self.json(200, cached)
            return
        result = masto_trends()
        CACHE.put("masto:trends", result)
        self.json(200, result)

    def api_masto_account(self, query: dict) -> None:
        acct = (query.get("acct") or [""])[0].strip().lstrip("@")
        if not MASTO_ACCT_RE.match(acct):
            self.fail(400, "acct must be a Mastodon username, optionally @instance.")
            return
        key = "masto:acct:" + acct.lower()
        cached = CACHE.get(key)
        if cached is None:
            profile = masto_account(acct)
            if not profile.get("id") or not profile["id"].isdigit():
                raise UpstreamError("That Mastodon account has no usable id.", 424)
            profile["items"] = masto_account_statuses(profile["id"]).get("items", [])
            cached = profile
            CACHE.put(key, cached)
        self.json(200, cached)

    # -- api: tumblr -------------------------------------------------------
    def api_tumblr_search(self, query: dict) -> None:
        tag = (query.get("tag") or [""])[0].strip().lstrip("#")
        if not tag or len(tag) > 100:
            self.fail(400, "tag is required and must be 100 characters or fewer.")
            return
        key = "tumblr:search:" + tag.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = tumblr_search(tag)
        CACHE.put(key, result)
        self.json(200, result)

    def api_tumblr_blog(self, query: dict) -> None:
        blog = (query.get("name") or [""])[0].strip().lower()
        if not TUMBLR_BLOG_RE.match(blog):
            self.fail(400, "name must be a Tumblr blog name.")
            return
        key = "tumblr:blog:" + blog
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = tumblr_blog(blog)
        CACHE.put(key, result)
        self.json(200, result)

    # -- api: dailymotion --------------------------------------------------
    def api_dm_search(self, query: dict) -> None:
        term = (query.get("q") or [""])[0].strip()
        if not term:
            self.fail(400, "q is required.")
            return
        if len(term) > 120:
            self.fail(400, "q must be 120 characters or fewer.")
            return
        key = "dm:search:" + term.lower()
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = dm_search(term)
        CACHE.put(key, result)
        self.json(200, result)

    def api_dm_channel(self, query: dict) -> None:
        channel = (query.get("c") or [""])[0].strip().lower()
        if not DM_CHANNEL_RE.match(channel):
            self.fail(400, "c must be a Dailymotion channel name.")
            return
        key = "dm:channel:" + channel
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = dm_channel(channel)
        CACHE.put(key, result)
        self.json(200, result)

    def api_dm_video(self, query: dict) -> None:
        video_id = (query.get("id") or [""])[0].strip()
        if not DM_ID_RE.match(video_id):
            self.fail(400, "id must be a Dailymotion video id.")
            return
        key = "dm:video:" + video_id
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = dm_video(video_id)
        CACHE.put(key, result)
        self.json(200, result)

    # -- api: vimeo --------------------------------------------------------
    def api_vimeo(self, query: dict) -> None:
        raw_url = (query.get("url") or [""])[0].strip()
        if not raw_url:
            self.fail(400, "url is required.")
            return
        parsed = urllib.parse.urlsplit(raw_url)
        if parsed.scheme not in ("http", "https"):
            self.fail(400, "URL must be absolute and use http(s).")
            return
        if (parsed.hostname or "").lower() not in ("vimeo.com", "www.vimeo.com"):
            self.fail(400, "Only vimeo.com video URLs are accepted.", host=parsed.hostname)
            return
        if not parsed.path.strip("/"):
            self.fail(400, "Provide a Vimeo video URL, not the homepage.")
            return
        canonical = "https://vimeo.com" + parsed.path
        key = "vimeo:" + canonical
        cached = CACHE.get(key)
        if cached is not None:
            self.json(200, cached)
            return
        result = vimeo_oembed(canonical)
        CACHE.put(key, result)
        self.json(200, result)

    def api_capabilities(self) -> None:
        """The measured state of every platform, served so the UI never guesses.

        Each row records what was actually reachable anonymously: search, feed,
        profile and how playback is delivered. "none" means measured and absent,
        never untried.
        """
        self.json(
            200,
            {
                "ok": True,
                "embeddable": [
                    "youtube-video",
                    "youtube-shorts",
                    "tiktok-video",
                    "facebook-video",
                    "facebook-page",
                ],
                "metadataOnly": ["instagram", "x", "reddit", "pinterest", "youtube-channel",
                                 "vimeo", "threads"],
                "platforms": [
                    {"id": "youtube", "name": "YouTube", "search": "yes", "feed": "yes",
                     "profile": "yes", "playback": "embed",
                     "note": "Search, Shorts, channels, playlists and related videos over public endpoints."},
                    {"id": "tiktok", "name": "TikTok", "search": "none", "feed": "profile-only",
                     "profile": "yes", "playback": "embed",
                     "note": "No anonymous search. Creator embed pages list public videos and play inline."},
                    {"id": "bluesky", "name": "Bluesky", "search": "yes", "feed": "yes",
                     "profile": "yes", "playback": "embed",
                     "note": "Public AppView reads, and video plays in-tab: the playlist and its "
                             "MPEG-TS segments are CORS-open, so the page fetches them and "
                             "transmuxes to fMP4 for Media Source."},
                    {"id": "mastodon", "name": "Mastodon", "search": "hashtags-only", "feed": "yes",
                     "profile": "yes", "playback": "handoff",
                     "note": "mastodon.social public API. Signed-out search returns accounts and tags, not statuses."},
                    {"id": "tumblr", "name": "Tumblr", "search": "yes", "feed": "yes",
                     "profile": "yes", "playback": "handoff",
                     "note": "Blog RSS plus the result set embedded in the public search page."},
                    {"id": "dailymotion", "name": "Dailymotion", "search": "yes", "feed": "yes",
                     "profile": "none", "playback": "handoff",
                     "note": "Public REST API, no key. Playback stays a hand-off: the CDN answers "
                             "only to a Dailymotion Referer and Origin and pins CORS to its own "
                             "origin, so fetching it here would mean forging those headers."},
                    {"id": "vimeo", "name": "Vimeo", "search": "none", "feed": "none",
                     "profile": "none", "playback": "handoff",
                     "note": "oEmbed metadata for a single video. Anonymous search and listings are refused."},
                    {"id": "reddit", "name": "Reddit", "search": "none", "feed": "ip-dependent",
                     "profile": "none", "playback": "handoff",
                     "note": "Public JSON and Atom listings. Datacentre IPs are blocked; a residential host answers normally."},
                    {"id": "instagram", "name": "Instagram", "search": "none", "feed": "none",
                     "profile": "none", "playback": "blocked",
                     "note": "Every anonymous public read is refused and embedding is denied by header."},
                    {"id": "threads", "name": "Threads", "search": "none", "feed": "none",
                     "profile": "none", "playback": "none",
                     "note": "Serves a JavaScript shell with no post payload and has no oEmbed endpoint. Unsupported."},
                    {"id": "facebook", "name": "Facebook", "search": "none", "feed": "none",
                     "profile": "embed", "playback": "embed",
                     "note": "Video and page plugins embed; there is no anonymous search or listing."},
                    {"id": "x", "name": "X", "search": "none", "feed": "none",
                     "profile": "none", "playback": "handoff",
                     "note": "oEmbed metadata only; the publishing endpoint is the sole anonymous surface."},
                    {"id": "pinterest", "name": "Pinterest", "search": "none", "feed": "none",
                     "profile": "none", "playback": "handoff",
                     "note": "oEmbed metadata for a single pin."},
                ],
                "notes": "Every row was measured from this host with no account, token or cookie. "
                         "Embeddability comes from live X-Frame-Options and CSP frame-ancestors headers.",
            },
        )

    # -- api: oembed -------------------------------------------------------

    def api_oembed(self, query: dict) -> None:
        url = (query.get("url") or [""])[0].strip()
        if not url:
            self.fail(400, "Provide ?url=<public post or video URL>.")
            return

        parsed = urllib.parse.urlsplit(url)
        if parsed.scheme not in ("http", "https"):
            self.fail(400, "URL must be absolute and use http(s).")
            return
        host = (parsed.hostname or "").lower()
        template = OEMBED_PROVIDERS.get(host)
        if template is None:
            self.fail(400, f"No oEmbed provider configured for host: {host}", host=host)
            return

        canonical = urllib.parse.urlunsplit(("https", parsed.netloc, parsed.path, parsed.query, ""))
        # Only the canonical URL is sent to the provider; no user data rides along.
        target = template.format(urllib.parse.quote(canonical, safe=""))
        cache_key = "oembed:" + target

        cached = CACHE.get(cache_key)
        if cached is not None:
            self.json(200, cached)
            return

        status, raw, _ = fetch(target, accept="application/json")
        if status != 200:
            raise UpstreamError(
                "This provider declined the metadata request. The post may be private, "
                "deleted, region-locked, or the provider is rate limiting.",
                502 if status >= 500 else 424,
                upstream=status,
            )

        try:
            data = json.loads(raw.decode("utf-8", "ignore"))
        except json.JSONDecodeError:
            raise UpstreamError("Provider returned a non-JSON oEmbed response.", 502, upstream=status)

        result = {
            "ok": True,
            "provider": data.get("provider_name", host),
            "type": data.get("type", "link"),
            "title": data.get("title", ""),
            "author": data.get("author_name", ""),
            "authorUrl": data.get("author_url", ""),
            "thumbnail": data.get("thumbnail_url", ""),
            "width": data.get("width"),
            "height": data.get("height"),
            "html": data.get("html", ""),
            "url": canonical,
            "source": host,
        }
        CACHE.put(cache_key, result)
        self.json(200, result)

    # -- api: feed ---------------------------------------------------------

    def api_feed(self, query: dict) -> None:
        kind = (query.get("type") or [""])[0].strip().lower()

        if kind == "youtube":
            channel = (query.get("channel") or [""])[0].strip()
            if not CHANNEL_ID_RE.match(channel):
                self.fail(400, "Provide a YouTube channel ID beginning with UC.")
                return
            url = f"https://www.youtube.com/feeds/videos.xml?channel_id={urllib.parse.quote(channel)}"
        elif kind == "reddit":
            sub = (query.get("sub") or [""])[0].strip().lstrip("r/")
            sort = (query.get("sort") or ["hot"])[0].strip().lower()
            if not SUBREDDIT_RE.match(sub):
                self.fail(400, "Provide a valid subreddit name.")
                return
            if sort not in SORT_VALUES:
                self.fail(400, "sort must be hot, new, top, or rising.")
                return
            if sort == "rising":
                url = f"https://www.reddit.com/r/{sub}/.rss"
            else:
                url = f"https://www.reddit.com/r/{sub}/{sort}/.rss"
        else:
            self.fail(400, "type must be 'youtube' or 'reddit'.")
            return

        check_host(url, FEED_HOSTS)
        cache_key = "feed:" + url
        cached = CACHE.get(cache_key)
        if cached is not None:
            self.json(200, cached)
            return

        status, raw, headers = fetch(url, accept="application/atom+xml,application/xml;q=0.9,*/*;q=0.8")

        # Reddit throttles www.reddit.com hard for anonymous readers.
        # rss.reddit.com is the same publisher on a different edge, so retry
        # there once before giving up.
        if status != 200 and kind == "reddit":
            alt_sort = "new" if sort == "rising" else sort
            alt = f"https://rss.reddit.com/r/{sub}/{alt_sort}"
            try:
                check_host(alt, FEED_HOSTS)
                alt_status, alt_raw, alt_headers = fetch(
                    alt, accept="application/atom+xml,application/xml;q=0.9,*/*;q=0.8"
                )
                if alt_status == 200:
                    status, raw, headers, url = alt_status, alt_raw, alt_headers, alt
            except UpstreamError:
                pass

        if status != 200:
            raise UpstreamError(
                "The upstream feed refused this request. Feeds are rate limited per source "
                "address, so this often clears on its own.",
                502 if status >= 500 else 424,
                upstream=status,
            )
        content_type = headers.get("content-type", "")
        if "html" in content_type and raw[:15].lstrip().lower().startswith(b"<!doctype"):
            raise UpstreamError("Upstream returned an HTML page instead of a feed.", 502, upstream=status)

        parsed_feed = parse_feed(raw)
        parsed_feed["ok"] = True
        parsed_feed["source"] = urllib.parse.urlsplit(url).hostname
        parsed_feed["fetchedAt"] = int(time.time())
        CACHE.put(cache_key, parsed_feed)
        self.json(200, parsed_feed)

    # -- api: reddit json --------------------------------------------------

    def api_reddit(self, query: dict) -> None:
        sub = (query.get("sub") or [""])[0].strip().lstrip("r/")
        sort = (query.get("sort") or ["hot"])[0].strip().lower()
        if not SUBREDDIT_RE.match(sub):
            self.fail(400, "Provide a valid subreddit name.")
            return
        if sort not in SORT_VALUES:
            self.fail(400, "sort must be hot, new, top, or rising.")
            return

        limit = (query.get("limit") or ["25"])[0]
        try:
            limit_n = max(1, min(100, int(limit)))
        except ValueError:
            limit_n = 25

        if sort == "rising":
            url = f"https://www.reddit.com/r/{sub}/rising.json?limit={limit_n}"
        else:
            url = f"https://www.reddit.com/r/{sub}/{sort}.json?limit={limit_n}"

        check_host(url, JSON_HOSTS)
        cache_key = "reddit:" + url
        cached = CACHE.get(cache_key)
        if cached is not None:
            self.json(200, cached)
            return

        status, raw, _ = fetch(url, accept="application/json")
        if status != 200:
            raise UpstreamError(
                "Reddit refused the public JSON endpoint from this server address. "
                "This is common for datacentre IPs. The RSS fallback may still work.",
                424,
                upstream=status,
            )

        try:
            payload = json.loads(raw.decode("utf-8", "ignore"))
        except json.JSONDecodeError:
            raise UpstreamError("Reddit returned a non-JSON body.", 502, upstream=status)

        document = normalise_reddit(payload)
        document["ok"] = True
        document["source"] = "www.reddit.com"
        document["fetchedAt"] = int(time.time())
        CACHE.put(cache_key, document)
        self.json(200, document)

    # -- api: channel resolution -------------------------------------------

    def api_channel(self, query: dict) -> None:
        handle = (query.get("handle") or [""])[0].strip().lstrip("/")
        if not handle:
            self.fail(400, "Provide ?handle=@name, c/name, or a channel ID.")
            return

        if CHANNEL_ID_RE.match(handle):
            self.json(200, {"ok": True, "channelId": handle, "resolved": True, "method": "direct"})
            return

        candidate = handle if handle.startswith(("@", "c/", "channel/")) else "@" + handle
        url = "https://www.youtube.com/" + candidate
        check_host(url, CHANNEL_HOSTS)
        cache_key = "chan:" + url
        cached = CACHE.get(cache_key)
        if cached is not None:
            self.json(200, cached)
            return

        status, raw, _ = fetch(url, accept="text/html")
        if status != 200:
            raise UpstreamError("Channel page was not reachable.", 424, upstream=status)

        html = raw.decode("utf-8", "ignore")
        match = re.search(r'"channelId":"(UC[A-Za-z0-9_\-]{20,24})"', html)
        if not match:
            match = re.search(r'"externalId":"(UC[A-Za-z0-9_\-]{20,24})"', html)
        if not match:
            match = re.search(r'channel/(UC[A-Za-z0-9_\-]{20,24})', html)

        if not match:
            raise UpstreamError(
                "Could not resolve that handle from the public channel page. "
                "Paste the channel ID directly instead.",
                404,
            )

        result = {
            "ok": True,
            "channelId": match.group(1),
            "resolved": True,
            "method": "html",
            "handle": candidate,
        }
        CACHE.put(cache_key, result)
        self.json(200, result)


def sys_stderr(message: str) -> None:
    try:
        print(message, flush=True)
    except Exception:
        pass


def main() -> None:
    if not os.path.isdir(APP_DIR):
        raise SystemExit(f"Missing app directory: {APP_DIR}")
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print(f"OJBS {VERSION} listening on http://{HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("shutting down", flush=True)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
