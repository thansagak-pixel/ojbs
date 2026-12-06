
import json, ssl, urllib.request, urllib.error, collections, re
ctx=ssl.create_default_context()
BUA="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
V="2.20250601.00.00"
out=[]
def call(path, body):
    h={"User-Agent":BUA,"Content-Type":"application/json","Accept":"*/*","Origin":"https://www.youtube.com",
       "Referer":"https://www.youtube.com/","X-YouTube-Client-Name":"1","X-YouTube-Client-Version":V}
    rq=urllib.request.Request(f"https://www.youtube.com/youtubei/v1/{path}?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
                              data=json.dumps(body).encode(), headers=h)
    with urllib.request.urlopen(rq,timeout=30,context=ctx) as r: return json.loads(r.read())
CB={"context":{"client":{"clientName":"WEB","clientVersion":V,"hl":"en","gl":"US"}}}

def ids(j):
    s=set()
    def w(o,d=0):
        if d>22: return
        if isinstance(o,dict):
            for k in ("videoId","contentId"):
                v=o.get(k)
                if isinstance(v,str) and re.match(r"^[A-Za-z0-9_-]{11}$",v): s.add(v)
            for v in o.values(): w(v,d+1)
        elif isinstance(o,list):
            for v in o: w(v,d+1)
    w(j); return s

for label, body in [
    ("FEtrending", {**CB,"browseId":"FEtrending"}),
    ("FEexplore",  {**CB,"browseId":"FEexplore"}),
    ("FElibrary",  {**CB,"browseId":"FElibrary"}),
    ("home-noid",  {**CB}),
]:
    try:
        j=call("browse", body); i=ids(j)
        out.append(f"{label}: ids={len(i)} sample={','.join(list(i)[:3])}")
    except Exception as e:
        out.append(f"{label}: FAIL {str(e)[:60]}")

# lockup tile shape
try:
    j=call("browse", {**CB,"browseId":"UC_x5XG1OV2P6uZZ5FSM9Ttw","params":"EgZ2aWRlb3M%3D"})
    found=[]
    def w(o,d=0):
        if d>20: return
        if isinstance(o,dict):
            if "lockupViewModel" in o:
                lv=o["lockupViewModel"]
                found.append({"cid":lv.get("contentId"),"type":lv.get("contentType"),
                              "meta":lv.get("metadata",{}).get("lockupMetadataViewModel",{}).get("title",{}).get("content")})
            for v in o.values(): w(v,d+1)
        elif isinstance(o,list):
            for v in o: w(v,d+1)
    w(j)
    out.append(f"LOCKUP tiles={len(found)}")
    for f in found[:3]: out.append("   "+json.dumps(f)[:150])
except Exception as e:
    out.append("LOCKUP FAIL "+str(e)[:60])

open("p3.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
