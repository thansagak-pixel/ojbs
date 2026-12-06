
import json, ssl, urllib.request, collections
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
V = "2.20250601.00.00"

def call(path, body):
    h = {"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*",
         "Origin":"https://www.youtube.com","Referer":"https://www.youtube.com/",
         "X-YouTube-Client-Name":"1","X-YouTube-Client-Version":V,"Cookie":"CONSENT=YES+1"}
    rq = urllib.request.Request(f"https://www.youtube.com/youtubei/v1/{path}?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                                data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(rq, timeout=30, context=ctx) as r:
        return json.loads(r.read())

ctx_body = {"context":{"client":{"clientName":"WEB","clientVersion":V,"hl":"en","gl":"US"}}}

out = []
j = call("search", {**ctx_body, "query":"lofi hip hop", "params":"EgIQAQ%3D%3D"})
acc = collections.Counter()
def walk(o, d=0):
    if d>14: return
    if isinstance(o, dict):
        for k,v in o.items():
            if k.endswith("Renderer"): acc[k]+=1
            walk(v,d+1)
    elif isinstance(o,list):
        for v in o: walk(v,d+1)
walk(j)
out.append("SEARCH renderers: " + ", ".join(f"{k}:{v}" for k,v in acc.most_common(10)))

def videos(node, found):
    if isinstance(node, dict):
        if "videoRenderer" in node:
            v = node["videoRenderer"]
            t = v.get("title",{}).get("runs",[{}])
            found.append({
                "id": v.get("videoId"),
                "title": "".join(r.get("text","") for r in t),
                "channel": "".join(r.get("text","") for r in v.get("ownerText",{}).get("runs",[])),
                "len": v.get("lengthText",{}).get("simpleText",""),
                "views": v.get("viewCountText",{}).get("simpleText",""),
                "thumb": (v.get("thumbnail",{}).get("thumbnails") or [{}])[-1].get("url","")[:60],
            })
        for v in node.values(): videos(v, found)
    elif isinstance(node, list):
        for v in node: videos(v, found)

found = []
videos(j, found)
out.append(f"SEARCH extracted={len(found)}")
for v in found[:4]:
    out.append("  " + json.dumps(v)[:190])

# related / next from a known video
try:
    n = call("next", {**ctx_body, "videoId":"aqz-KE-bpKQ"})
    acc2 = collections.Counter(); acc.clear()
    walk(n)
    out.append("NEXT renderers: " + ", ".join(f"{k}:{v}" for k,v in acc.most_common(8)))
    rel = []
    videos(n, rel)
    out.append(f"NEXT related={len(rel)}")
    for v in rel[:3]:
        out.append("  " + json.dumps(v)[:150])
except Exception as e:
    out.append("NEXT fail " + str(e)[:100])

open("p_yt2.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
