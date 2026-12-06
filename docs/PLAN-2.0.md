# OJBS 2.0 — technical plan

Written after measuring what is actually reachable. Every claim here was verified with a
live request before it was written; the probe scripts are in this repo.

## What the research established

### YouTube — fully buildable

YouTube's web client talks to `youtubei/v1/{search,next,browse}`. Those endpoints need no
account and no OAuth. Measured:

| Surface | Result |
|---|---|
| `search` (Videos filter) | **20 videos**, each with id, title, channel, length, views, thumbnail |
| `search` (Shorts filter) | **28 video ids**, 25 `shortsLockupViewModel` tiles |
| `next` (related shelf) | **12 related videos** |
| `browse` channel → Videos tab | **33 `lockupViewModel` tiles** with `contentId` + title |
| `browse` FEwhat_to_watch (home) | 0 items — requires a fully initialised web session |
| `browse` FEtrending / FEexplore | HTTP 400 |

So: search, shorts, channels, related and playlists are real. The **personalised home feed is
not obtainable**, and faking one would be dishonest. OJBS therefore ships a **Discover** page
built from topic searches — real videos, real metadata, labelled as discover, never as "For
you".

### TikTok — partial, but a real frontend is possible

No anonymous feed or search API exists. Two surfaces do work:

| Surface | Result |
|---|---|
| `tiktok.com/oembed?url=…/@user` | 200 JSON — display name, avatar |
| `tiktok.com/embed/@user` | 200, **12 unique video ids parseable from the HTML**, no framing headers |

That is enough for a genuine creator frontend: OJBS parses the ids, fetches oEmbed per video
for title and cover, and renders its **own** grid and vertical player — not a bare iframe.
TikTok search and a global "For You" do not exist anonymously and will not be faked.

### Instagram — blocked

| Attempt | Result |
|---|---|
| `instagram.com`, `/p/{code}/embed/`, `/reel/{code}/embed/` | `X-Frame-Options: DENY` |
| `i.instagram.com/api/v1/users/web_profile_info` | 429 |
| `instagram.com/{user}/?__a=1` | 403 login wall |
| `api.instagram.com/oembed` | HTML login page, not JSON |

Instagram requires a session for every public read. OJBS ships an honest status page for it
rather than a broken shell.

### Prior art evaluated

| Project | Verdict |
|---|---|
| **Invidious** | Its own API is exactly the same innertube calls OJBS now makes directly. Public instances return 403 for this host and are volunteer-run with frequent outages, so a hard dependency would be worse than the direct call. Not integrated. |
| **Piped** | Same conclusion; `pipedapi.kavin.rocks/trending` returned a Cloudflare 403 from here. |
| **Nitter (X)** | Effectively abandoned; X killed guest-account access in 2023. |

Conclusion: call the platform endpoints directly, keep zero runtime dependencies, and do not
inherit a third party's uptime or licence risk.

## Architecture

Keep the existing shape — Python stdlib server, vanilla ES-module front end, zero
dependencies — because it is auditable and it works. Extend it.

```
server.py
  ├── innertube client      search · next · browse  (URL built from a literal, never caller input)
  ├── tiktok client         creator embed scrape → video ids → oEmbed metadata
  ├── reddit client         existing .json / .rss paths
  └── allowlist             unchanged: host + path regex, no arbitrary proxy
app/
  ├── shell.js              tabs, history, bookmarks, omnibox
  ├── platforms/
  │     youtube.js          home · search · shorts · watch · channel · playlist
  │     tiktok.js           creator profile · video · vertical player
  │     reddit.js           listings
  │     instagram.js        honest status + documented reason
  │     generic.js          X · Facebook · Pinterest cards
  └── theme per platform    YouTube red, TikTok cyan/pink, Reddit orange, IG gradient
```

## Order of work

1. Innertube client in `server.py` with `visitorData` reuse, lockup + shorts extractors.
2. YouTube endpoints: `search`, `shorts`, `related`, `channel`, `playlist`, `discover`.
3. TikTok endpoints: `user` (ids + metadata), `video`.
4. Front end: per-platform shells, distinct layout and colour per platform.
5. Tests: extend `tests/smoke_test.py` to hit every endpoint and assert non-empty results.
6. Docs: update README and COMPATIBILITY with the measured 2.0 table.

## Rules held throughout

- No account, no OAuth, no cookies forwarded, no API keys beyond the public web key that
  every youtube.com page carries.
- No arbitrary URL proxy. Every upstream URL is built from a literal plus validated parts.
- No framing-header defeat, no CAPTCHA solving, no rate-limit evasion.
- Nothing is labelled working until a test asserts it returns real content.
