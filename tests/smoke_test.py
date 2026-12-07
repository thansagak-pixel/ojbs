
import json, threading, time, urllib.request, urllib.error, sys
sys.path.insert(0, ".")
import server

srv = server.ThreadingHTTPServer(("127.0.0.1", 8731), server.Handler)
srv.daemon_threads = True
th = threading.Thread(target=srv.serve_forever, daemon=True)
th.start()
time.sleep(0.4)

BASE = "http://127.0.0.1:8731"
tests = [
 ("health", "/api/health"),
 ("index", "/"),
 ("css", "/styles.css"),
 ("js", "/app.js"),
 ("hls", "/hls.js"),
 ("favicon", "/favicon.svg"),
 ("caps", "/api/capabilities"),
 ("oembed yt", "/api/oembed?url=" + urllib.parse.quote("https://www.youtube.com/watch?v=dQw4w9WgXcQ")),
 ("oembed tt", "/api/oembed?url=" + urllib.parse.quote("https://www.tiktok.com/@scout2015/video/6718335390845095173")),
 ("oembed badhost", "/api/oembed?url=" + urllib.parse.quote("https://evil.example.com/x")),
 ("feed yt", "/api/feed?type=youtube&channel=UC_x5XG1OV2P6uZZ5FSM9Ttw"),
 ("feed bad", "/api/feed?type=nope"),
 ("reddit", "/api/reddit?sub=popular&sort=hot"),
 ("yt search", "/api/yt/search?q=" + urllib.parse.quote("minecraft survival")),
 ("yt search empty", "/api/yt/search?q="),
 ("yt shorts", "/api/yt/shorts?q=dance"),
 ("yt related", "/api/yt/related?id=aqz-KE-bpKQ"),
 ("yt related bad", "/api/yt/related?id=nope"),
 ("yt channel", "/api/yt/channel?c=" + urllib.parse.quote("@GoogleDevelopers")),
 ("yt playlist", "/api/yt/playlist?id=PLBCF2DAC6FFB574DE"),
 ("yt playlist bad", "/api/yt/playlist?id=../../etc"),
 ("yt discover", "/api/yt/discover"),
 ("yt suggest", "/api/yt/suggest?q=" + urllib.parse.quote("minecraft")),
 ("yt suggest short", "/api/yt/suggest?q=m"),
 ("yt suggest empty", "/api/yt/suggest?q="),
 ("tiktok user", "/api/tiktok/user?user=natgeo"),
 ("tiktok user bad", "/api/tiktok/user?user=" + urllib.parse.quote("bad/../handle")),
 ("bsky search", "/api/bsky/search?q=minecraft"),
 ("bsky people", "/api/bsky/people?q=nasa"),
 ("bsky profile", "/api/bsky/profile?actor=bsky.app"),
 ("bsky profile bad", "/api/bsky/profile?actor="),
 ("bsky feed", "/api/bsky/feed?actor=bsky.app"),
 ("masto trends", "/api/masto/trends"),
 ("masto tag", "/api/masto/tag?tag=photography"),
 ("masto account", "/api/masto/account?acct=Gargron"),
 ("tumblr search", "/api/tumblr/search?tag=photography"),
 ("tumblr blog", "/api/tumblr/blog?name=nasa"),
 ("dm search", "/api/dm/search?q=minecraft"),
 ("dm channel", "/api/dm/channel?c=music"),
 ("dm video", "/api/dm/video?id=x2t6jme"),
 ("dm video bad", "/api/dm/video?id=../../etc"),
 ("vimeo", "/api/vimeo?url=" + urllib.parse.quote("https://vimeo.com/76979871")),
 ("vimeo badhost", "/api/vimeo?url=" + urllib.parse.quote("https://evil.example.com/x")),
 ("traversal", "/../../server.py"),
]

# Endpoints that must return real content, not just a 200. Assertions run after
# the status sweep so a regression names the surface that broke.
CONTENT = [
 ("yt search", "/api/yt/search?q=" + urllib.parse.quote("minecraft survival"), "items", 5),
 ("yt shorts", "/api/yt/shorts?q=dance", "items", 5),
 ("yt related", "/api/yt/related?id=aqz-KE-bpKQ", "items", 5),
 ("yt channel", "/api/yt/channel?c=" + urllib.parse.quote("@GoogleDevelopers"), "items", 3),
 ("yt playlist", "/api/yt/playlist?id=PLBCF2DAC6FFB574DE", "items", 3),
 ("yt discover", "/api/yt/discover", "items", 20),
 ("tiktok user", "/api/tiktok/user?user=natgeo", "videos", 5),
 ("bsky search", "/api/bsky/search?q=photography", "items", 10),
 ("bsky people", "/api/bsky/people?q=nasa", "actors", 3),
 ("bsky feed", "/api/bsky/feed?actor=bsky.app", "items", 10),
 ("masto trends", "/api/masto/trends", "tags", 3),
 ("masto tag", "/api/masto/tag?tag=photography", "items", 5),
 ("masto account", "/api/masto/account?acct=Gargron", "items", 5),
 ("tumblr search", "/api/tumblr/search?tag=photography", "items", 5),
 ("tumblr blog", "/api/tumblr/blog?name=nasa", "items", 5),
 ("dm search", "/api/dm/search?q=minecraft", "items", 10),
 ("dm channel", "/api/dm/channel?c=music", "items", 10),
 ("caps platforms", "/api/capabilities", "platforms", 12),
]
# Shape assertions: the fields every payload has to carry, whatever the counts
# happen to be on the day. Counts alone would pass a payload that dropped its
# profile block or its captions, so the keys are checked too.
SHAPE = [
 ("yt suggest", "/api/yt/suggest?q=" + urllib.parse.quote("minecraft"),
  ["ok", "query", "items"]),
 ("yt suggest short", "/api/yt/suggest?q=m", ["ok", "query", "items"]),
 ("tiktok user", "/api/tiktok/user?user=natgeo",
  ["ok", "user", "videos", "nickname", "signature", "followers", "hearts",
   "following", "avatar", "verified", "private", "author", "authorUrl"]),
 ("oembed yt", "/api/oembed?url=" + urllib.parse.quote("https://www.youtube.com/watch?v=dQw4w9WgXcQ"),
  ["ok", "title", "author", "thumbnail"]),
 ("bsky search", "/api/bsky/search?q=photography", ["ok", "query", "items"]),
 ("bsky profile", "/api/bsky/profile?actor=bsky.app",
  ["ok", "handle", "name", "followers", "posts", "url"]),
 ("masto account", "/api/masto/account?acct=Gargron",
  ["ok", "acct", "name", "followers", "statuses", "items"]),
 ("tumblr search", "/api/tumblr/search?tag=photography", ["ok", "tag", "items"]),
 ("tumblr blog", "/api/tumblr/blog?name=nasa", ["ok", "blog", "items"]),
 ("dm search", "/api/dm/search?q=minecraft", ["ok", "query", "items"]),
 ("dm video", "/api/dm/video?id=x2t6jme", ["ok", "id", "title", "url", "thumbnail"]),
 ("vimeo", "/api/vimeo?url=" + urllib.parse.quote("https://vimeo.com/76979871"),
  ["ok", "title", "author", "url"]),
 ("caps platforms", "/api/capabilities", ["ok", "platforms", "embeddable"]),
]

# Every video row in a TikTok profile has to carry an id and a caption field.
ROW_KEYS = [
 ("tiktok user", "/api/tiktok/user?user=natgeo", "videos", ["id", "caption"]),
 ("bsky search", "/api/bsky/search?q=photography", "items",
  ["id", "text", "author", "handle", "url"]),
 ("masto tag", "/api/masto/tag?tag=photography", "items",
  ["id", "text", "acct", "url"]),
 ("tumblr search", "/api/tumblr/search?tag=photography", "items",
  ["id", "url", "blog", "text"]),
 ("dm search", "/api/dm/search?q=minecraft", "items",
  ["id", "title", "url", "thumbnail"]),
]

out = []
for name, path in tests:
    try:
        rq = urllib.request.Request(BASE + path, headers={"User-Agent": "test"})
        with urllib.request.urlopen(rq, timeout=25) as r:
            body = r.read()
            out.append(name + "|" + str(r.status) + "|" + r.headers.get("content-type","-") + "|" + str(len(body)))
    except urllib.error.HTTPError as e:
        out.append(name + "|" + str(e.code) + "|" + (e.headers.get("content-type") or "-") + "|" + e.read(300).decode("utf-8","ignore")[:160])
    except Exception as e:
        out.append(name + "|ERR|" + type(e).__name__ + "|" + str(e)[:160])

for name, path, field, minimum in CONTENT:
    try:
        rq = urllib.request.Request(BASE + path, headers={"User-Agent": "test"})
        with urllib.request.urlopen(rq, timeout=40) as r:
            payload = json.loads(r.read())
        count = len(payload.get(field) or [])
        out.append("CONTENT " + name + "|" + field + "=" + str(count) + "|" +
                   ("PASS" if count >= minimum else "FAIL expected>=" + str(minimum)))
    except Exception as e:
        out.append("CONTENT " + name + "|ERR|" + type(e).__name__ + "|" + str(e)[:160])

def _get_json(path, timeout):
    rq = urllib.request.Request(BASE + path, headers={"User-Agent": "test"})
    with urllib.request.urlopen(rq, timeout=timeout) as r:
        return json.loads(r.read())


for name, path, keys in SHAPE:
    try:
        payload = _get_json(path, 40)
        missing = [k for k in keys if k not in payload]
        out.append("SHAPE " + name + "|" + ("PASS" if not missing else
                   "FAIL missing " + ",".join(missing)))
    except Exception as e:
        out.append("SHAPE " + name + "|ERR|" + type(e).__name__ + "|" + str(e)[:160])

for name, path, field, keys in ROW_KEYS:
    try:
        rows = _get_json(path, 40).get(field) or []
        bad = [i for i, row in enumerate(rows) if not isinstance(row, dict) or
               any(k not in row for k in keys)]
        out.append("ROWS " + name + "|" + field + "=" + str(len(rows)) + "|" +
                   ("PASS" if rows and not bad else
                    ("FAIL rows " + str(bad) if rows else "FAIL empty")))
    except Exception as e:
        out.append("ROWS " + name + "|ERR|" + type(e).__name__ + "|" + str(e)[:160])

# The transmuxer has to arrive as a plain script ahead of the app module,
# and it has to expose the player the card calls.
try:
    rq = urllib.request.Request(BASE + "/hls.js", headers={"User-Agent": "test"})
    with urllib.request.urlopen(rq, timeout=25) as r:
        ctype = (r.headers.get("content-type") or "").lower()
        text = r.read().decode("utf-8", "ignore")
    ok = "javascript" in ctype and "OJBSHLS" in text and "attach" in text
    out.append("HLS script|" + ("PASS" if ok else
               "FAIL ctype=" + ctype + " hasPlayer=" + str("OJBSHLS" in text)))
except Exception as e:
    out.append("HLS script|ERR|" + type(e).__name__ + "|" + str(e)[:160])

# --- 2.4: a single post is fetchable, and a missing one says so ------------
# The record key changes as people post, so the handle and rkey are lifted from
# a live search rather than frozen here. A hardcoded key would rot and start
# reporting a working endpoint as broken.
try:
    seed = _get_json("/api/bsky/search?q=photography", 40).get("items") or []
    if not seed:
        out.append("POST fetch|FAIL search returned no posts to test with")
    else:
        handle, rkey = seed[0]["handle"], seed[0]["id"]
        path = ("/api/bsky/post?actor=" + urllib.parse.quote(handle) +
                "&rkey=" + urllib.parse.quote(rkey))
        payload = _get_json(path, 40)
        post = payload.get("post") or {}
        missing = [k for k in ("ok", "post", "parent") if k not in payload]
        missing += ["post." + k for k in ("handle", "id", "text", "hashtags") if k not in post]
        out.append("POST fetch|" + ("PASS" if not missing else "FAIL missing " + ",".join(missing)))
        same = post.get("handle") == handle and post.get("id") == rkey
        out.append("POST identity|" + ("PASS" if same else
                   "FAIL asked for " + handle + "/" + rkey + " got " +
                   str(post.get("handle")) + "/" + str(post.get("id"))))
except Exception as e:
    out.append("POST fetch|ERR|" + type(e).__name__ + "|" + str(e)[:160])

# A deleted or invented record is a 404, not a 502. Calling a missing post an
# outage would be a false statement about the upstream.
try:
    rq = urllib.request.Request(BASE + "/api/bsky/post?actor=bsky.app&rkey=3zzzzzzzzzz2z",
                                headers={"User-Agent": "test"})
    urllib.request.urlopen(rq, timeout=30)
    out.append("POST missing|FAIL expected 404, got 200")
except urllib.error.HTTPError as e:
    out.append("POST missing|" + ("PASS" if e.code == 404 else "FAIL got " + str(e.code)))
except Exception as e:
    out.append("POST missing|ERR|" + type(e).__name__ + "|" + str(e)[:160])

# Validation still sits in front of the upstream call.
for label, path in [
    ("POST no rkey", "/api/bsky/post?actor=bsky.app"),
    ("POST bad actor", "/api/bsky/post?actor=&rkey=abc"),
]:
    try:
        rq = urllib.request.Request(BASE + path, headers={"User-Agent": "test"})
        urllib.request.urlopen(rq, timeout=20)
        out.append(label + "|FAIL expected 400")
    except urllib.error.HTTPError as e:
        out.append(label + "|" + ("PASS" if e.code == 400 else "FAIL got " + str(e.code)))
    except Exception as e:
        out.append(label + "|ERR|" + type(e).__name__ + "|" + str(e)[:160])

# 2.3 behaviour has to survive 2.4: Bluesky plays in-tab, Dailymotion does not.
try:
    rows = {row["id"]: row for row in (_get_json("/api/capabilities", 20).get("platforms") or [])}
    got = (rows.get("bluesky", {}).get("playback"),
           rows.get("dailymotion", {}).get("playback"))
    out.append("CAPS playback|" + ("PASS" if got == ("embed", "handoff") else "FAIL " + str(got)))
except Exception as e:
    out.append("CAPS playback|ERR|" + type(e).__name__ + "|" + str(e)[:160])

import os
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_server.txt"),
     "w", encoding="utf-8").write("\n".join(out))
srv.shutdown()
print("TESTS DONE")
