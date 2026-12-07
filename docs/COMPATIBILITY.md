# Compatibility — measured evidence

This file records the raw observations the compatibility table in the README is built from.
It is a measurement log, not marketing copy.

**Method.** Plain `GET` requests from a Python 3 client with a desktop Chrome user agent,
following no redirects, reading response headers only plus the first few hundred bytes of the
body. Two header families decide whether a page can render inside an `<iframe>`:

- `X-Frame-Options` — `DENY` or `SAMEORIGIN` forbids third-party framing.
- `Content-Security-Policy: frame-ancestors` — an allowlist of origins permitted to frame
  the document. `'self'` means only the platform itself.

A document with **neither** header can be framed by anyone. That is the set OJBS is allowed
to use.

> **Re-run this yourself.** These endpoints are not contractual. Platforms change them.
> `docs/compatibility_probe.py` is the script that produced the tables below.

---

## Framing — main site versus embed surface

| Target | Status | `X-Frame-Options` | `frame-ancestors` | Framable |
|---|---|---|---|---|
| `youtube.com` | 200 | `SAMEORIGIN` | — | ❌ |
| `youtube.com/embed/{id}` | 200 | — | — | ✅ |
| `youtube-nocookie.com/embed/{id}` | 200 | — | — | ✅ |
| `tiktok.com` | 200 | — | `tea-va.bytedance.net www.tiktok.com` | ❌ |
| `tiktok.com/player/v1/{id}` | 200 | — | — | ✅ |
| `tiktok.com/embed/v2/{id}` | 200 | — | — | ✅ |
| `tiktok.com/embed/@user` | 200 | — | — | ✅ (and names its own video ids) |
| `instagram.com` | 200 | `DENY` | — | ❌ |
| `instagram.com/p/{code}/embed/` | 200 | `DENY` | — | ❌ |
| `instagram.com/reel/{code}/embed/` | 200 | `DENY` | — | ❌ |
| `facebook.com` | 400 | `DENY` | — | ❌ |
| `facebook.com/plugins/video.php` | 200 | — | — | ✅ |
| `facebook.com/plugins/page.php` | 200 | — | — | ✅ |
| `facebook.com/plugins/post.php` | 400 | `DENY` | — | ❌ |
| `x.com` | 200 | `SAMEORIGIN` | `'self' https://x.com https://x.com:443 …` | ❌ |
| `reddit.com` | 200 | `SAMEORIGIN` | — | ❌ |
| `pinterest.com` | 200 | `SAMEORIGIN` | `'self'` | ❌ |

**Consequence.** Six documents are framable, and every one of them is an *embed surface* the
platform publishes on purpose. Every main site is closed. There is no legitimate path from
here to rendering a platform's own UI, so OJBS does not pretend otherwise.

---

## Data endpoints

| Endpoint | Status | `Content-Type` | CORS | Usable |
|---|---|---|---|---|
| `youtube.com/oembed` | 200 | `application/json` | echoes `Origin` | ✅ server or browser |
| `youtube.com/feeds/videos.xml?channel_id=…` | 200 | `text/xml` | — | ✅ server |
| `tiktok.com/oembed` | 200 | `application/json` | `*` | ✅ server or browser |
| `pinterest.com/oembed.json` | 200 | `application/json` | — | ✅ server only |
| `graph.facebook.com/…/oembed_video` | 200 | `application/json` | `*` | ✅ server or browser |
| `publish.twitter.com/oembed` | 404 | `text/html` | — | ⚠️ needs a real status ID |
| `api.instagram.com/oembed` | 200 | `text/html` | — | ❌ returns a login page, not JSON |
| `reddit.com/oembed` | 400 | `text/plain` | — | ❌ does not accept listing URLs |

Where CORS is absent, the browser cannot read the response and the request must go through
`server.py`. That is why the proxy exists and why Pinterest works at all.

---

## Reddit, specifically

Reddit is the one platform whose outcome depends on **where the request originates**, so it
gets its own section.

| Endpoint | Datacentre host | Notes |
|---|---|---|
| `www.reddit.com/r/{sub}/hot.json` | 403 | HTML challenge body, not JSON |
| `www.reddit.com/search.json` | 403 | same |
| `api.reddit.com/r/{sub}` | 403 | same |
| `www.reddit.com/r/{sub}/hot/.rss` | 404 / 429 | refused or rate-limited; no entries either way |
| `rss.reddit.com/r/{sub}/hot` | 404 | feed shell, no entries |
| `old.reddit.com` | 200 | HTML interstitial |

Five distinct user-agent strings were tried — a spoofed desktop Chrome UA, Reddit's own
documented `platform:app:version (by /u/user)` format, a generic bot UA, bare `ojbs/1.0.0`,
and `curl/8.4.0`. **All five produced identical 403s**, which establishes that the refusal is
IP-based and not user-agent-based. Spoofing harder is therefore both useless and pointless.

From a residential connection the same `.json` and `.rss` endpoints answer normally without
authentication. OJBS is built for that case and degrades cleanly for the other one.

---

## Anonymous platform APIs — what actually answers

The framing table above decides what can be *embedded*. This section decides what can be
*listed*: whether a surface returns real content to a caller with no account, no cookie and
no key of its own.

### YouTube — `youtubei/v1`

A signed-out youtube.com page talks to `/youtubei/v1/{search,next,browse}` itself. Those
calls carry a public web key that ships inside every youtube.com page, plus a client name and
version. There is no account involved and no quota attached to the caller — the same key is
served to every visitor.

| Call | Result |
|---|---|
| `search`, `params=EgIQAQ%3D%3D` (Videos) | **20** videos, id + title + channel + length + views + published |
| `search`, `params=EgIYAQ%3D%3D` (Shorts) | **28** ids, 25 `shortsLockupViewModel` tiles |
| `next`, `videoId=…` | **12** related videos |
| `browse`, channel id + `params=EgZ2aWRlb3M%3D` (Videos tab) | **33** `lockupViewModel` tiles |
| `browse`, `VL` + playlist id | **10** playlist entries |
| `navigation/resolve_url` | resolves `@handle` to a `UC…` browse id |
| `browse`, `FEwhat_to_watch` (home) | **0** items — needs a fully initialised session |
| `browse`, `FEtrending` / `FEexplore` | **400** |

Consequence: search, Shorts, related, channels and playlists are real. A personalised home
feed is not obtainable, so OJBS ships a labelled **Discover** grid built from topic searches
instead of a fabricated recommendation list.

YouTube's own layouts changed shape underneath this: channel and playlist surfaces return
`lockupViewModel` tiles rather than `videoRenderer`, and Shorts returns
`shortsLockupViewModel`. The server walks all three shapes, which is why the counts above are
non-zero where a single-shape parser returned nothing.

### YouTube — search suggestions

| Endpoint | Result |
|---|---|
| `suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=minecraft` | **200**, plain JSON, 10 suggestions |
| `…&ds=` (no `yt`) | 200, but general web suggestions rather than video ones |
| 1-character query | 200 with an empty suggestion list, so the UI keeps a 2-character floor |

No key, no cookie, no client version. The `firefox` client is the one that answers with JSON
instead of a JSONP wrapper, so the proxy never has to strip a callback.

### TikTok — creator embed only

| Attempt | Result |
|---|---|
| `api/search/general/full` | TLS alert — connection refused at handshake |
| `api/recommend/item_list` | `{"status_code": 0}` with **no items** |
| `api/user/detail` | empty body |
| `tiktok.com/oembed?url=…/@user` | 200 JSON — display name and avatar |
| `tiktok.com/embed/@user` | 200, server-rendered, **12 unique video ids parseable from the HTML**, each with a caption where the blob carries one |
| profile blob | nickname, signature, follower/like/following counts, avatar, `verified`, `privateAccount` all present |
| `tiktok.com/embed/v2/@user` | 400 — only `/embed/@user` works |

Consequence: OJBS can build a real creator page — parse the ids, fetch oEmbed metadata, play
each video with the official player — but cannot list a global feed or run a search. Both are
absent, not hidden.

### Instagram — nothing answers without a session

| Attempt | Result |
|---|---|
| `i.instagram.com/api/v1/users/web_profile_info/?username=` | **429** |
| `instagram.com/{user}/?__a=1&__d=dis` | **403 / 401**, login wall |
| `instagram.com/api/v1/users/web_profile_info` | **429** |
| `api.instagram.com/oembed` | 200 but `text/html` login page, not JSON |

Every public read path requires a session cookie. OJBS holds no cookies and will not borrow
one, so Instagram is a documented hand-off.

---

## What OJBS deliberately does not do

- It does not strip, rewrite, or forge `X-Frame-Options` or `frame-ancestors`.
- It does not run a headless browser to render a platform's site and re-serve it as pixels.
- It does not rotate proxies, residential or otherwise, to defeat rate limits.
- It does not solve CAPTCHAs.
- It does not call an authenticated API on your behalf, and holds no account keys. The one
  credential in the codebase is YouTube's public web key, the string every youtube.com page
  serves to every visitor; it identifies no user and carries no quota.
- It does not cache media; every byte of video comes from the platform's own server.

Each of those would be a way around a control a platform set on purpose. The concept is
served better by a version that keeps working next year.
