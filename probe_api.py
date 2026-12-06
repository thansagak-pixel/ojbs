
import json, urllib.request, urllib.parse
B="http://127.0.0.1:8000"
def g(p):
    try:
        with urllib.request.urlopen(B+p, timeout=40) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()
    except Exception as e:
        return 0, str(e).encode()

out=[]
st,b = g("/api/yt/search?q="+urllib.parse.quote("satisfying art"))
out.append(f"yt search|{st}|{len(b)}B")
try:
    j=json.loads(b); items=j.get("items",[])
    out.append(f"  items={len(items)}")
    for it in items[:3]: out.append("   "+it["id"]+" | "+it["title"][:45]+" | "+it["channel"][:22]+" | "+it["length"])
except Exception as e: out.append("  parse "+str(e)[:80]+" "+b[:100].decode("utf-8","ignore"))

st,b = g("/api/yt/related?id=aqz-KE-bpKQ")
out.append(f"yt related|{st}|{len(b)}B")
try:
    j=json.loads(b); items=j.get("items",[])
    out.append(f"  items={len(items)}")
    for it in items[:3]: out.append("   "+it["id"]+" | "+it["title"][:45]+" | "+it["channel"][:22])
except Exception as e: out.append("  parse "+str(e)[:80])

st,b = g("/api/tiktok/user?user=natgeo")
out.append(f"tt user|{st}|{len(b)}B")
try:
    j=json.loads(b); out.append("  "+json.dumps({k:j.get(k) for k in ("user","title","author","embedUrl")})[:200])
except Exception as e: out.append("  parse "+str(e)[:80]+" "+b[:120].decode("utf-8","ignore"))

st,b = g("/api/yt/search?q=")
out.append(f"yt search empty|{st}|{b[:60].decode('utf-8','ignore')}")

open("p_api.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
