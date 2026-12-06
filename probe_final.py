
import json, ssl, urllib.request, urllib.error
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
V = "2.20250601.00.00"
out=[]
def get(url, hdr=None, timeout=25):
    h={"User-Agent":BUA,"Accept":"*/*"}; 
    if hdr: h.update(hdr)
    rq=urllib.request.Request(url, headers=h)
    try:
        with urllib.request.urlopen(rq,timeout=timeout,context=ctx) as r:
            return r.status, {k.lower():v for k,v in r.headers.items()}, r.read(600000)
    except urllib.error.HTTPError as e:
        return e.code, {k.lower():v for k,v in e.headers.items()}, e.read(2000)
    except Exception as e:
        return 0, {}, str(e).encode()

def call(path, body):
    h={"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*","Origin":"https://www.youtube.com",
       "Referer":"https://www.youtube.com/","X-YouTube-Client-Name":"1","X-YouTube-Client-Version":V,"Cookie":"CONSENT=YES+1"}
    rq=urllib.request.Request(f"https://www.youtube.com/youtubei/v1/{path}?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                              data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(rq,timeout=30,context=ctx) as r:
        return json.loads(r.read())
CB={"context":{"client":{"clientName":"WEB","clientVersion":V,"hl":"en","gl":"US"}}}

def extract(node, found, d=0):
    if d>18: return
    if isinstance(node,dict):
        for key in ("videoRenderer","compactVideoRenderer","endScreenVideoRenderer","reelItemRenderer"):
            if key in node:
                v=node[key]
                tid=v.get("videoId")
                t=v.get("title",{})
                title="".join(r.get("text","") for r in t.get("runs",[])) or t.get("simpleText","")
                ch=v.get("shortBylineText") or v.get("ownerText") or v.get("longBylineText") or {}
                chan="".join(r.get("text","") for r in ch.get("runs",[]))
                if tid and title:
                    found.append({"id":tid,"title":title[:70],"channel":chan[:40]})
        for v in node.values(): extract(v,found,d+1)
    elif isinstance(node,list):
        for v in node: extract(v,found,d+1)

for label, body in [
    ("search", {**CB,"query":"minecraft","params":"EgIQAQ%3D%3D"}),
    ("related", {**CB,"videoId":"aqz-KE-bpKQ"}),
    ("channelVideos", {**CB,"browseId":"UC_x5XG1OV2P6uZZ5FSM9Ttw","params":"EgZ2aWRlb3PyBgQKAjoA"}),
]:
    try:
        j=call("browse" if label=="channelVideos" else ("search" if label=="search" else "next"), body)
        f=[]; extract(j,f)
        uniq={}
        for x in f: uniq[x["id"]]=x
        out.append(f"YT {label}: {len(uniq)} unique")
        for x in list(uniq.values())[:3]: out.append("   "+json.dumps(x)[:120])
    except Exception as e:
        out.append(f"YT {label}: FAIL {str(e)[:80]}")

for label,url in [
    ("tt embed user","https://www.tiktok.com/embed/@natgeo"),
    ("tt embed v2 user","https://www.tiktok.com/embed/v2/@natgeo"),
    ("tt oembed profile","https://www.tiktok.com/oembed?url=https%3A%2F%2Fwww.tiktok.com%2F%40natgeo"),
]:
    st,h,b=get(url)
    xfo=h.get("x-frame-options","-"); csp=h.get("content-security-policy","")
    fa="-"
    if "frame-ancestors" in csp:
        i=csp.find("frame-ancestors"); fa=csp[i:i+40]
    out.append(f"{label}|{st}|xfo={xfo}|fa={fa}|len={len(b)}|{b[:70].decode('utf-8','ignore').replace(chr(10),' ')}")

open("p_final.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
