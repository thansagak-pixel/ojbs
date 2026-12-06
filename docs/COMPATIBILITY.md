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

## What OJBS deliberately does not do

- It does not strip, rewrite, or forge `X-Frame-Options` or `frame-ancestors`.
- It does not run a headless browser to render a platform's site and re-serve it as pixels.
- It does not rotate proxies, residential or otherwise, to defeat rate limits.
- It does not solve CAPTCHAs.
- It does not call an authenticated API on your behalf, and holds no API keys.
- It does not cache media; every byte of video comes from the platform's own server.

Each of those would be a way around a control a platform set on purpose. The concept is
served better by a version that keeps working next year.
