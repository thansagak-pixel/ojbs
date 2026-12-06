import urllib.request
try:
    print(urllib.request.urlopen('http://127.0.0.1:8000/api/yt/search?q=cats',timeout=40).status)
except Exception as e:
    print('ERR', e)