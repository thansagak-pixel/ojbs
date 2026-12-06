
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
 ("tiktok user", "/api/tiktok/user?user=natgeo"),
 ("tiktok user bad", "/api/tiktok/user?user=" + urllib.parse.quote("bad/../handle")),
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

import os
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_server.txt"),
     "w", encoding="utf-8").write("\n".join(out))
srv.shutdown()
print("TESTS DONE")
