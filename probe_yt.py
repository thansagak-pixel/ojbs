
import json, ssl, urllib.request, urllib.error, collections
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
out = []

def walk(o, acc, depth=0):
    if depth > 12: return
    if isinstance(o, dict):
        for k, v in o.items():
            if k.endswith("Renderer") or k.endswith("ViewModel"):
                acc[k] += 1
            walk(v, acc, depth+1)
    elif isinstance(o, list):
        for v in o: walk(v, acc, depth+1)

def innertube(query, ver, extra_headers, sp=None):
    body = {"context":{"client":{"clientName":"WEB","clientVersion":ver,"hl":"en","gl":"US"}},"query":query}
    if sp: body["params"] = sp
    h = {"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*",
         "Origin":"https://www.youtube.com","Referer":"https://www.youtube.com/",
         "X-YouTube-Client-Name":"1","X-YouTube-Client-Version":ver,
         "Cookie":"CONSENT=YES+1"}
    h.update(extra_headers)
    rq = urllib.request.Request("https://www.youtube.com/youtubei/v1/search?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                                data=json.dumps(body).encode(), headers=h)
    try:
        with urllib.request.urlopen(rq, timeout=25, context=ctx) as r:
            return r.status, r.read(400000)
    except urllib.error.HTTPError as e:
        return e.code, e.read(3000)
    except Exception as e:
        return 0, str(e).encode()

st, b = innertube("lofi hip hop", "2.20250601.00.00", {})
out.append(f"A status={st} len={len(b)}")
try:
    j = json.loads(b)
    acc = collections.Counter()
    walk(j, acc)
    top = sorted(acc.items(), key=lambda x: -x[1])[:12]
    out.append("A renderers=" + ", ".join(f"{k}:{v}" for k,v in top))
    out.append("A toplevel=" + ",".join(list(j.keys())[:10]))
    s = json.dumps(j)
    out.append("A hasContents=" + str("contents" in j) + " err=" + str(j.get("error") or "-")[:120])
except Exception as e:
    out.append("A parse fail " + str(e)[:100] + " | " + b[:300].decode("utf-8","ignore"))

# Video-only filter (sp=EgIQAQ%3D%3D)
st, b = innertube("cats", "2.20250601.00.00", {}, sp="EgIQAQ%3D%3D")
try:
    j = json.loads(b); acc = collections.Counter(); walk(j, acc)
    out.append(f"B sp-filter status={st} len={len(b)} " + ", ".join(f"{k}:{v}" for k,v in sorted(acc.items(), key=lambda x:-x[1])[:8]))
except Exception as e:
    out.append(f"B status={st} parse fail {str(e)[:80]}")

open("p_yt.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
