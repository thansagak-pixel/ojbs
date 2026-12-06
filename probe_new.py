
import json, ssl, urllib.request, urllib.error
ctx = ssl.create_default_context()
BUA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
out = []

def req(url, data=None, headers=None, timeout=20):
    h = {"User-Agent": BUA, "Accept": "*/*"}
    if headers: h.update(headers)
    body = None
    if data is not None:
        body = json.dumps(data).encode()
        h["Content-Type"] = "application/json"
    rq = urllib.request.Request(url, data=body, headers=h)
    try:
        with urllib.request.urlopen(rq, timeout=timeout, context=ctx) as r:
            return r.status, r.headers.get("content-type","-"), r.read(200000)
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("content-type","-"), e.read(2000)
    except Exception as e:
        return 0, "-", str(e).encode()

# ---- YouTube innertube search ----
VERS = ["2.20240101.00.00", "2.20250601.00.00", "2.20251201.00.00"]
for v in VERS:
    st, ct, b = req("https://www.youtube.com/youtubei/v1/search?key=AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8&prettyPrint=false",
        {"context":{"client":{"clientName":"WEB","clientVersion":v,"hl":"en","gl":"US"}},"query":"lofi hip hop"})
    n = 0
    try:
        j = json.loads(b)
        s = json.dumps(j)
        n = s.count('"videoRenderer"')
    except Exception: pass
    out.append(f"innertube search v{v}|{st}|{ct[:20]}|videoRenderers={n}|{b[:80].decode('utf-8','ignore')}")

# ---- YouTube results HTML scrape ----
st, ct, b = req("https://www.youtube.com/results?search_query=lofi+hip+hop&hl=en&gl=US")
txt = b.decode("utf-8","ignore")
out.append(f"results html|{st}|{ct[:20]}|len={len(txt)}|hasInitData={'ytInitialData' in txt}|vids={txt.count(chr(34)+'videoId'+chr(34)+':')}")

# ---- YouTube oembed on a search-derived id? skip ----

# ---- TikTok APIs ----
for label, url, hdr in [
    ("tt search general", "https://www.tiktok.com/api/search/general/full/?keyword=cats&count=10", {"Referer":"https://www.tiktok.com/"}),
    ("tt user detail", "https://www.tiktok.com/api/user/detail/?uniqueId=natgeo", {"Referer":"https://www.tiktok.com/"}),
    ("tt item list", "https://www.tiktok.com/api/recommend/item_list/?count=10", {"Referer":"https://www.tiktok.com/"}),
]:
    st, ct, b = req(url, headers=hdr)
    out.append(f"{label}|{st}|{ct[:20]}|{b[:70].decode('utf-8','ignore').replace(chr(10),' ')}")

# ---- TikTok oembed for a profile URL ----
st, ct, b = req("https://www.tiktok.com/oembed?url=" + urllib.parse.quote("https://www.tiktok.com/@natgeo", safe=""))
out.append(f"tt oembed profile|{st}|{ct[:20]}|{b[:90].decode('utf-8','ignore')}")

# ---- Instagram public web profile ----
st, ct, b = req("https://i.instagram.com/api/v1/users/web_profile_info/?username=natgeo",
                {"x-ig-app-id":"936619743392459","Referer":"https://www.instagram.com/","Accept":"*/*"})
out.append(f"ig web_profile_info|{st}|{ct[:20]}|len={len(b)}|{b[:90].decode('utf-8','ignore')}")

st, ct, b = req("https://www.instagram.com/natgeo/?__a=1&__d=dis", {"x-ig-app-id":"936619743392459"})
out.append(f"ig __a=1|{st}|{ct[:20]}|len={len(b)}|{b[:90].decode('utf-8','ignore')}")

st, ct, b = req("https://www.instagram.com/api/v1/users/web_profile_info/?username=natgeo", {"x-ig-app-id":"936619743392459"})
out.append(f"ig www api v1|{st}|{ct[:20]}|len={len(b)}|{b[:90].decode('utf-8','ignore')}")

import urllib.parse
open("p_new.txt","w",encoding="utf-8").write("\n".join(out))
print("DONE")
