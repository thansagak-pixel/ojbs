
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
 ("traversal", "/../../server.py"),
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

import os
open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "test_server.txt"),
     "w", encoding="utf-8").write("\n".join(out))
srv.shutdown()
print("TESTS DONE")
