
import json, ssl, urllib.request, urllib.error, collections, re
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
V = "2.20250601.00.00"
out = []

def call(path, body):
    h={"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*","Origin":"https://www.youtube.com",
       "Referer":"https://www.youtube.com/","X-YouTube-Client-Name":"1","X-YouTube-Client-Version":V}
    rq=urllib.request.Request(f"https://www.youtube.com/youtubei/v1/{path}?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                              data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(rq,timeout=30,context=ctx) as r:
        return json.loads(r.read())

CB={"context":{"client":{"clientName":"WEB","clientVersion":V,"hl":"en","gl":"US"}}}

def count(j):
    acc=collections.Counter()
    def w(o,d=0):
        if d>18: return
        if isinstance(o,dict):
            for k,v in o.items():
                if k.endswith("Renderer") or k.endswith("ViewModel"): acc[k]+=1
                w(v,d+1)
        elif isinstance(o,list):
            for v in o: w(v,d+1)
    w(j); return acc

def video_ids(j):
    ids=set()
    def w(o,d=0):
        if d>20: return
        if isinstance(o,dict):
            if "videoId" in o and isinstance(o["videoId"],str) and re.match(r"^[A-Za-z0-9_-]{11}$", o["videoId"]):
                ids.add(o["videoId"])
            for v in o.values(): w(v,d+1)
        elif isinstance(o,list):
            for v in o: w(v,d+1)
    w(j); return ids

for label, path, body in [
    ("HOME", "browse", {**CB, "browseId":"FEwhat_to_watch"}),
    ("SHORTS", "browse", {**CB, "browseId":"FEshorts"}),
    ("CHAN_VIDEOS", "browse", {**CB, "browseId":"UC_x5XG1OV2P6uZZ5FSM9Ttw", "params":"EgZ2aWRlb3M%3D"}),
    ("PLAYLIST", "browse", {**CB, "browseId":"PLBCF2DAC6FFB574DE"}),
]:
    try:
        j=call(path, body)
        a=count(j); ids=video_ids(j)
        out.append(f"{label}: ids={len(ids)} | " + ", ".join(f"{k}:{v}" for k,v in a.most_common(6)))
        out.append("   sample " + ",".join(list(ids)[:3]))
    except Exception as e:
        out.append(f"{label}: FAIL {type(e).__name__} {str(e)[:80]}")

# Shorts via search filter
try:
    j=call("search", {**CB,"query":"funny","params":"EgIYAQ%3D%3D"})
    out.append(f"SEARCH_SHORTS: ids={len(video_ids(j))} | " + ", ".join(f"{k}:{v}" for k,v in count(j).most_common(5)))
except Exception as e:
    out.append("SEARCH_SHORTS FAIL "+str(e)[:80])

# ---- TikTok creator embed page -> can we extract video ids? ----
def get(url, hdr=None):
    h={"User-Agent":BUA,"Accept":"text/html,*/*"}
    if hdr: h.update(hdr)
    rq=urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(rq,timeout=25,context=ctx) as r:
            return r.status, r.read(600000)
    except urllib.error.HTTPError as e:
        return e.code, e.read(2000)
    except Exception as e:
        return 0, str(e).encode()

st, b = get("https://www.tiktok.com/embed/@natgeo")
t = b.decode("utf-8","ignore")
digits = re.findall(r'"id":"(\d{15,25})"', t)
alt    = re.findall(r'/video/(\d{15,25})', t)
itemid = re.findall(r'data-e2e="[^"]*"[^>]*data-id="(\d{15,25})"', t)
out.append(f"TT embed @natgeo|{st}|len={len(t)}|idjson={len(set(digits))}|videopath={len(set(alt))}|dataid={len(set(itemid))}")
out.append("   sample " + ",".join(list(set(digits))[:3]))
out.append("   hasScript=" + str("__UNIVERSAL_DATA_FOR_REHYDRATION__" in t) + " hasSIGI=" + str("SIGI_STATE" in t))

open("p2.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
