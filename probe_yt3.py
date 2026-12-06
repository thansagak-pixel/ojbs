
import json, ssl, urllib.request, collections
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
V = "2.20250601.00.00"
out = []

def call(path, body):
    h = {"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*",
         "Origin":"https://www.youtube.com","Referer":"https://www.youtube.com/",
         "X-YouTube-Client-Name":"1","X-YouTube-Client-Version":V,"Cookie":"CONSENT=YES+1"}
    rq = urllib.request.Request(f"https://www.youtube.com/youtubei/v1/{path}?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                                data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(rq, timeout=30, context=ctx) as r:
        return json.loads(r.read())

CB = {"context":{"client":{"clientName":"WEB","clientVersion":V,"hl":"en","gl":"US"}}}

n = call("next", {**CB, "videoId":"aqz-KE-bpKQ"})
acc = collections.Counter()
def walk(o,d=0):
    if d>16: return
    if isinstance(o,dict):
        for k,v in o.items():
            if k.endswith("Renderer"): acc[k]+=1
            walk(v,d+1)
    elif isinstance(o,list):
        for v in o: walk(v,d+1)
walk(n)
out.append("NEXT all: " + ", ".join(f"{k}:{v}" for k,v in acc.most_common(14)))

def grab(node, accs):
    if isinstance(node,dict):
        if "compactVideoRenderer" in node:
            v=node["compactVideoRenderer"]
            accs.append({"id":v.get("videoId"),
              "title":"".join(r.get("text","") for r in v.get("title",{}).get("runs",[])),
              "channel":"".join(r.get("text","") for r in v.get("shortBylineText",{}).get("runs",[]))})
        for v in node.values(): grab(v,accs)
    elif isinstance(node,list):
        for v in node: grab(v,accs)

rel=[]; grab(n,rel)
out.append(f"NEXT compact={len(rel)}")
for r in rel[:3]: out.append("  "+json.dumps(r)[:130])

# channel browse -> videos tab
try:
    b = call("browse", {**CB, "browseId":"UC_x5XG1OV2P6uZZ5FSM9Ttw", "params":"EgZ2aWRlb3PyBgQKAjoA"})
    acc2=collections.Counter(); 
    def walk2(o,d=0):
        if d>16: return
        if isinstance(o,dict):
            for k,v in o.items():
                if k.endswith("Renderer"): acc2[k]+=1
                walk2(v,d+1)
        elif isinstance(o,list):
            for v in o: walk2(v,d+1)
    walk2(b)
    out.append("BROWSE all: " + ", ".join(f"{k}:{v}" for k,v in acc2.most_common(8)))
    rv=[]; grab(b,rv)
    out.append(f"BROWSE videoRenderers={len(rv)}")
    for r in rv[:3]: out.append("  "+json.dumps(r)[:130])
except Exception as e:
    out.append("BROWSE fail "+str(e)[:80])

open("p_yt3.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
