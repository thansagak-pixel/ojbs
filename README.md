# OJBS — Open Social Browser

A browser-shaped front end for the **public** web of social media. Open YouTube videos,
TikTok clips, Facebook videos, Reddit communities and more without signing in to any of
them, and without this app ever asking you for a password.

No account. No third-party credentials. No tracking pixels. No build step, no npm, no
node_modules — the whole thing is a Python standard-library server plus one vanilla
ES-module front end.

---

## The honest summary first

Most of the concept works. One part of it cannot work, and no amount of engineering will
change that.

**What works:** opening and playing public content from platforms that publish an embed
surface (YouTube, TikTok, Facebook video/page, plus metadata for X, Pinterest, Reddit),
searching and browsing real feeds where a platform publishes a public surface — YouTube,
Bluesky, Mastodon, Tumblr and Dailymotion all answer anonymous search and listing requests
from this server, and Reddit listings answer from a residential connection — plus a genuine
browser shell with tabs, history, bookmarks, recently-watched, back/forward, dark mode, and
a local on-device state store.

**What cannot work:** rendering *another platform's own site* inside this one. Every major
platform sends `X-Frame-Options: SAMEORIGIN` or `X-Frame-Options: DENY`, or a Content
Security Policy `frame-ancestors` directive, which instructs the browser to refuse to
display that site inside a frame. The only way around a header like that is to strip or
forge it, which means bypassing an access control the platform deliberately set. OJBS does
not do that, and the alternatives people usually reach for — a headless browser farm, a
scraping pool, a residential proxy mesh — are the same bypass wearing a different hat,
plus a way to get an IP range banned.

So OJBS does the legitimate version instead: it uses each platform's **published embed
surface** for anything that renders, its **published feeds and oEmbed endpoints** for
anything it can list, and for everything else it hands you a clean, one-click hand-off to
the real thing on the real site. It tells you which is which, per platform, in the UI and
in the table below.

Nothing here fakes a result. When a platform refuses, the app says so and says why.

---

## Compatibility table

Measured, not assumed. Every row below comes from a real HTTP request against the live
platform; the raw evidence is in [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md).

Legend — **Embed**: does the content render inside OJBS · **Feed**: can OJBS list public
content · **Search**: does OJBS search inside the platform · **Profile**: can OJBS show a
public profile.

| Platform | Embed | Feed | Search | Profile | Notes |
|---|---|---|---|---|---|
| **YouTube** | ✅ video + Shorts | ✅ search, Shorts, channel, playlist, discover | ✅ in-app | ✅ channel page | The strongest integration. Main site is `X-Frame-Options: SAMEORIGIN`, but `/embed/` and `youtube-nocookie.com/embed/` send no framing headers at all, so playback is real and in-app. Search, related videos, Shorts, channel uploads and playlists all come from YouTube's own `youtubei/v1` web endpoints — the same ones a signed-out youtube.com page calls, using the public web key that every youtube.com page ships with. No API key of yours, no quota, no account. A personalised home feed does not exist without a session, so the home page is a labelled **Discover** grid built from topic searches rather than a fake "For you" feed. Comments have no anonymous endpoint. |
| **TikTok** | ✅ player | ⚠️ per creator | ❌ | ✅ creator + videos | `tiktok.com/player/v1/{id}` and `/embed/v2/{id}` send no framing headers. oEmbed is `Access-Control-Allow-Origin: *`. Main site blocks framing via `frame-ancestors tea-va.bytedance.net www.tiktok.com`. `tiktok.com/embed/@user` is server-rendered and names its own public video ids, so OJBS parses those ids and plays them in its own creator grid — a real creator page, not a bare iframe. There is no anonymous global feed and no anonymous search endpoint: TikTok answers every keyless feed and search request with `status_code: 0` and no items, and that is not faked. |
| **Facebook** | ✅ video, ✅ page | ❌ | ⚠️ hand-off | ✅ page plugin | The only platform whose *plugin* surface still frames: `plugins/video.php` and `plugins/page.php` are clean, and `graph.facebook.com/oembed_video` is CORS-open. `plugins/post.php` returns 400 + `X-Frame-Options: DENY`, so posts do not embed. Bare facebook.com returns 400 to non-browser clients. |
| **X (Twitter)** | ⚠️ metadata only | ❌ | ⚠️ hand-off | ❌ | `x.com` sends `X-Frame-Options: SAMEORIGIN` and `frame-ancestors 'self' https://x.com`. oEmbed at `publish.twitter.com/oembed` returns post HTML for real status IDs, but nothing in it is embeddable as a live tweet feed. No anonymous search API has existed since the 2023 API change. |
| **Reddit** | ❌ | ✅ * | ✅ * | ✅ * | Reddit refuses to be framed (`SAMEORIGIN`). Its `.json` and `.rss` endpoints are the legitimate anonymous read path and OJBS uses them — see the note below, because whether they answer depends on **where the server runs**. |
| **Pinterest** | ❌ | ❌ | ⚠️ hand-off | ❌ | `X-Frame-Options: SAMEORIGIN` plus `frame-ancestors 'self'`. `/oembed.json` works and returns real JSON, but sends no CORS header, so it must be fetched server-side — which is exactly what OJBS's proxy does. |
| **Instagram** | ❌ | ❌ | ⚠️ hand-off | ❌ | The hardest block: `X-Frame-Options: DENY` on the site **and** on `/p/{code}/embed/` and `/reel/{code}/embed/`. The legacy `api.instagram.com/oembed` now returns an HTML login page instead of JSON. Nothing is embeddable, so OJBS hands off. |
| **Bluesky** | ✅ video plays in-tab | ✅ search + author feed | ✅ in-app | ✅ profile + feed | The best new integration. `api.bsky.app` answers `searchPosts`, `searchActors`, `getProfile` and `getAuthorFeed` with no token. Note the host: the documented alias `public.api.bsky.app` returns **403** for `searchPosts`, so OJBS calls the host that actually serves the request. Video posts expose a public HLS playlist on `video.bsky.app` whose segments are MPEG-TS. No browser feeds TS to `<video>`, so the page demuxes the transport stream and re-muxes it as fragmented MP4 for Media Source Extensions. The manifest and segments are `Access-Control-Allow-Origin: *`, so the browser reads them directly and **no video byte passes through OJBS**. |
| **Mastodon** | ⚠️ hand-off | ✅ tag + account | ⚠️ hashtags only | ✅ account + statuses | `mastodon.social` serves the standard public API: `accounts/lookup`, `accounts/{id}/statuses`, `timelines/tag/{tag}` and `trends/tags` all answer without a token. Signed-out `/api/v2/search` returns **accounts and hashtags, never statuses**, and `/api/v1/search` no longer exists — so OJBS browses by tag and by account and says exactly that instead of showing an empty search box. |
| **Tumblr** | ⚠️ hand-off | ✅ tag search + blog RSS | ✅ in-app | ✅ blog feed | Two public surfaces. Every blog serves `/<blog>.tumblr.com/rss` (RSS 2.0, ~20 items, media inside the HTML `description`). `www.tumblr.com/search/<tag>` is server-rendered and carries its result set inside the React Query dehydrated state — 22 real posts with ids, captions, `postUrl`, tags and NPF image blocks — so tag search works without an API key. `api.tumblr.com` itself answers 401 without one. |
| **Dailymotion** | ⚠️ hand-off | ✅ search + channels | ✅ in-app | ❌ | `api.dailymotion.com` needs no key for `/videos?search=` and `/videos?channel=`. Playlists need auth and are not offered. Playback is HLS only (`player/metadata` returns a single `application/x-mpegURL` entry, no progressive MP4), and the CDN is deliberately gated: the manifest answers **403** with no `Referer`, **403** with a Dailymotion `Referer` alone, and **200** only when the request also carries `Origin: https://www.dailymotion.com` — while pinning `Access-Control-Allow-Origin` to that same origin. Playing it in-tab would mean forging both headers to defeat hotlink protection, so OJBS does not, and a video opens with full metadata and a hand-off. |
| **Vimeo** | ❌ | ❌ | ❌ | ❌ | `api.vimeo.com` needs a token and `vimeo.com/search` answers **403**; channel pages are JavaScript shells. The only reachable surface is `vimeo.com/api/oembed.json`, which returns real metadata for one video. OJBS shows that metadata and hands off. |
| **Threads** | ❌ | ❌ | ❌ | ❌ | Measured and unsupported. `threads.net/@user` returns a 281 KB SPA shell with zero `og:` tags and zero post payload in its 29 JSON blobs; a post URL returns the identical shell. There is no oEmbed endpoint (`/api/oembed` → 404). Nothing anonymous exists to build on. |

`*` Reddit: the endpoint is public and unauthenticated, but Reddit rate-limits and IP-blocks
**anonymous** traffic from datacentre ranges. From a laptop on a home connection it answers
normally; from a cloud VM it may return `403` or `429`. OJBS detects this and tells you so
rather than showing an empty page. This is a hosting-environment constraint, not a bug, and
it is the single most likely thing to look broken on first deploy — see
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md#reddit-and-datacentre-ip-blocks).

---

## What you can actually do

**Browsing**
- A real tab strip: open, close, switch, and each tab keeps its own back/forward stack.
- An address bar that accepts a full URL, a bare domain, `r/subreddit`, `@channel`,
  `yt:VIDEOID`, `tt:VIDEOID`, or an `ojbs://` route.
- Back, forward, reload.
- Bookmarks and history, stored locally, with per-entry delete and a one-click clear.
- Dark and light themes; the choice is remembered.
- Responsive down to phone width; keyboard shortcuts for everything common.
- Deep-linkable routes, so any tab is a URL you can share or bookmark.

**YouTube**
- **Suggestions as you type.** The search box autocompletes from YouTube's public suggestion
  endpoint, debounced, with arrow-key selection.
- **Tabbed unified search.** One query, four tabs — YouTube renders real results in-app, and
  TikTok, Reddit and Instagram explain honestly why no anonymous search exists.
- **Search in-app.** Type a query, get a real thumbnail grid of real results, click through to
  play. No hand-off, no new tab, no API key.
- **Discover.** A labelled home page of public videos across popular subjects. YouTube serves
  no personalised home feed to a signed-out session, so this says so and shows a spread of
  real uploads instead of pretending to know what you like.
- **Watch page.** The video plays in-app and an **Up next** shelf of related videos sits
  beneath it, from the same source YouTube's own watch page uses.
- **Shorts.** A snap-scrolling vertical feed of real Shorts, each one playable in place.
- **Channels.** Open any channel by `@handle` or `UC…` id and see its uploads as a grid.
- **Playlists.** Open any public playlist and play through it.

**TikTok**
- Watch any public TikTok video in-app via the official player.
- Open any public creator by `@handle`: OJBS reads the creator's public embed, parses the
  video ids, and renders **its own** creator grid that plays each one in place.
- **Cross-creator discovery.** `ojbs://ttu/` (the TikTok chip) gathers the newest public
  videos from several creators in parallel and lists them with their real captions, each one
  opening the player. It is built from creator embeds OJBS can actually read, not from a feed
  that does not exist.
- TikTok offers no anonymous feed and no anonymous search. OJBS says that plainly on the
  creator page instead of inventing a feed.

**Bluesky**
- **Search posts** in-app and read them as a real feed: text, images, avatars, like and
  repost counts, timestamps.
- **People search** as a chip strip; tap a handle to open that account.
- **Profiles** with banner, avatar, bio, post/follower/following counts, and the author's
  recent feed below.
- **Video plays in-tab.** A video post shows its poster and a play button; pressing it
  fetches the public playlist and its MPEG-TS segments straight from `video.bsky.app` and
  transmuxes them to fragmented MP4 in the page, then hands the result to Media Source
  Extensions. Controls, volume and fullscreen are the browser's own. Nothing starts
  transmuxing until you press play, so a feed of ten clips stays cheap.
- Handles work in the address bar: paste `bsky.app/profile/…` or type `ojbs://bsky/<handle>`.

**Mastodon**
- **Trending tags** from mastodon.social on the home page, each one opening its timeline.
- **Tag timelines** as real status cards with author, instance-qualified handle, media and
  engagement counts.
- **Accounts** by username or `user@instance`, with bio, counts and recent statuses.
- Search is hashtag-and-account only because that is all the instance returns signed out;
  the UI says so on the tab rather than showing a search box that silently fails.

**Tumblr**
- **Tag search** in-app. Results come from the public search page's embedded state, so you
  get real posts with captions, images, tags, note counts and links back to the post.
- **Blog feeds** over RSS: open any blog by name and read its recent posts.
- `<blog>.tumblr.com` and `tumblr.com/<blog>` both route to the blog page.

**Dailymotion**
- **Search and channel browsing** in-app: real titles, thumbnails, durations, uploaders and
  view counts, 30 results a page.
- **Video pages** carry the full description and metadata plus a hand-off. The CDN serves
  the manifest only to a request carrying both a Dailymotion `Referer` and a Dailymotion
  `Origin`, and pins CORS to its own origin, so fetching it from here would mean forging
  those headers. The measured matrix is in `docs/COMPATIBILITY.md`.

**Vimeo**
- Metadata card for any `vimeo.com/<id>` URL: title, author, duration, thumbnail.
- No search, no feed, no profile — Vimeo refuses all three anonymously, and the page says so.

**Everything else**
- Watch Facebook videos and show a Facebook page in-app.
- Browse any Reddit community's hot/new/top/rising listing as cards, when Reddit answers.
- Pull metadata cards for X posts and Pinterest pins.
- Hand off to Instagram, X, Pinterest and platform search where no anonymous surface exists,
  with the query already filled in.

**Anonymous by construction**
- No account, no email, no login form anywhere in the product.
- The server never accepts, stores, proxies or logs a third-party password, cookie, or
  session token. It sends no cookies upstream, and it discards the client's `Cookie` header.
- Your tabs, history and bookmarks live only in your browser's `localStorage` — nothing is
  sent to the server, because the server has no endpoint to receive it.
- Query strings are never written to the request log.
- No analytics, no telemetry, no third-party scripts, no fonts or CDNs. The app loads four
  files, all from its own origin.

---

## Architecture

```
   browser
   ├── app/index.html      shell markup
   ├── app/styles.css      design tokens, dark + light
   └── app/app.js          router · tabs · history · bookmarks · renderers
         │
         │  same-origin JSON, credentials: 'omit'
         ▼
   server.py  (Python 3, stdlib only, ThreadingHTTPServer)
         │
         │  allowlisted host + path regex, no redirects followed
         ▼
   platform public endpoints
     ├── oEmbed      youtube · tiktok · pinterest · twitter · facebook graph
     ├── Atom/RSS    youtube channel · reddit listings
     └── JSON        reddit listings
   + <iframe> embeds   youtube / tiktok player / facebook plugins
```

The front end never talks to a platform directly except through an `<iframe>` the platform
itself published for that purpose. Everything else goes through `server.py`, which is not a
general-purpose proxy: it holds an allowlist of `(host, path-regex)` pairs and refuses
anything that does not match. There is no `?url=` parameter that will fetch an arbitrary
address. See [docs/SECURITY.md](docs/SECURITY.md) for the full threat model.

Full design notes: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Quick start

Requires **Python 3.9 or newer**. Nothing else. No `pip install`, no `npm install`, no
build step.

```bash
git clone https://github.com/thansagak-pixel/ojbs.git
cd ojbs
python server.py
```

Open <http://127.0.0.1:8000>.

Windows PowerShell, if `python` is not the command you use:

```powershell
py server.py
```

### Configuration

All configuration is environment variables. Every one has a working default.

| Variable | Default | Meaning |
|---|---|---|
| `HOST` | `0.0.0.0` | Bind address. Use `127.0.0.1` to accept only local connections. |
| `PORT` | `8000` | Bind port. Most PaaS platforms inject their own, see the deployment doc. |
| `APP_DIR` | `./app` | Directory served as static files. |
| `UPSTREAM_TIMEOUT` | `12` | Seconds allowed per upstream request. |
| `MAX_UPSTREAM_BYTES` | `4194304` | Hard cap on a response body (4 MiB). |
| `CACHE_TTL` | `300` | Seconds an upstream response is reused. |
| `CACHE_MAX_ENTRIES` | `512` | In-memory cache entries before eviction. |
| `RATE_LIMIT_PER_MIN` | `180` | Requests per client IP per minute. |
| `VERSION` | `1.0.0` | Reported by `/api/health`. |

```bash
PORT=3000 HOST=127.0.0.1 RATE_LIMIT_PER_MIN=60 python server.py
```

### Tests

```bash
python tests/smoke_test.py
```

Boots the real handler on `127.0.0.1:8731`, exercises every route including the negative
ones (unknown host, unknown feed type, path traversal), and writes `tests/test_server.txt`.
A Reddit row reporting `424` is an expected environment result, not a failure — see the
Reddit note above. The suite also asserts payload shapes (`SHAPE` rows) and per-row keys
(`ROWS` rows), so a payload that keeps its status but drops its captions or profile block
fails loudly instead of passing on a status code alone.

---

## Deployment

```bash
docker build -t ojbs .
docker run -p 8000:8000 ojbs
```

A `Dockerfile` and a `Procfile` are included, so Render, Railway, Fly.io, and Heroku-style
hosts work with no changes. Static host? Not suitable — the API needs the Python process.

Full walkthrough with per-platform notes:
[docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

---

## API

Every endpoint returns JSON. Errors are `{"ok": false, "error": "..."}` with a real HTTP
status. Responses carry `Cache-Control: no-store` for errors and the configured TTL for
successful upstream reads.

| Endpoint | Purpose |
|---|---|
| `GET /api/health` | Liveness and version. |
| `GET /api/capabilities` | Machine-readable version of the compatibility table. |
| `GET /api/oembed?url=` | Normalised oEmbed metadata for a supported platform URL. |
| `GET /api/feed?type=youtube&channel=UC…` | A channel's recent uploads. Accepts `@handle`, `channel/UC…`, `c/name`. |
| `GET /api/feed?type=reddit&sub=&sort=` | A community's listing as Atom. `sort` ∈ hot, new, top, rising. |
| `GET /api/reddit?sub=&sort=&limit=` | The same listing as JSON, with score and comment counts. |
| `GET /api/channel?handle=` | Resolve a YouTube handle to a channel ID. |
| `GET /api/yt/search?q=` | Anonymous YouTube search — up to 60 real videos with id, title, channel, length, views, thumbnail. |
| `GET /api/yt/related?id=` | Related videos for a video id, minus the video itself. |
| `GET /api/yt/shorts?q=` | Shorts, filtered by a query or a broad public search when the query is empty. |
| `GET /api/yt/channel?c=` | A channel's uploads by `@handle`, `UC…` id or `c/name`. |
| `GET /api/yt/playlist?id=` | A public playlist's videos by playlist id. |
| `GET /api/yt/discover` | The Discover grid: public videos gathered across topic searches. |
| `GET /api/yt/suggest?q=` | YouTube autocomplete suggestions for the search box. Queries under two characters return an empty list. |
| `GET /api/tiktok/user?user=` | A public TikTok creator: display name, avatar, bio, follower/like/following counts, verified and private flags, and the recent videos with their captions, parsed from the creator embed. |
| `GET /api/bsky/search?q=` | Public Bluesky post search — text, author, handle, avatar, counts, first image, video playlist, permalink. |
| `GET /api/bsky/people?q=` | Bluesky actor search — handle, display name, avatar, bio. |
| `GET /api/bsky/profile?actor=` | A Bluesky profile: name, bio, avatar, banner, post/follower/following counts. |
| `GET /api/bsky/feed?actor=` | A Bluesky account's author feed, normalised like search rows. |
| `GET /api/masto/tag?tag=` | A mastodon.social hashtag timeline as status rows with media and counts. |
| `GET /api/masto/trends` | The instance's trending tags with use counts. |
| `GET /api/masto/account?acct=` | A Mastodon account (username or `user@instance`) plus its recent statuses. |
| `GET /api/tumblr/search?tag=` | Tumblr tag search, decoded from the public search page's embedded result state. |
| `GET /api/tumblr/blog?name=` | A Tumblr blog's RSS feed as normalised post rows. |
| `GET /api/dm/search?q=` | Dailymotion video search over the keyless public API. |
| `GET /api/dm/channel?c=` | A Dailymotion channel's recent videos. |
| `GET /api/dm/video?id=` | One Dailymotion video's metadata and description. |
| `GET /api/vimeo?url=` | Vimeo oEmbed metadata for a single `vimeo.com` video URL. |

### Routes

The address bar understands these. Anything else is treated as a search.

| Input | Goes to |
|---|---|
| `ojbs://home` | Start page |
| `ojbs://yt/VIDEOID` or `ojbs://youtube/VIDEOID` | YouTube player |
| `ojbs://ytc/@handle` | YouTube channel |
| `ojbs://yt` or `ojbs://discover` | YouTube Discover |
| `ojbs://yts/<query>` or `ojbs://ytsearch/<query>` | YouTube search results |
| `ojbs://ytch/@handle` | YouTube channel uploads |
| `ojbs://shorts?q=` | Shorts vertical feed |
| `ojbs://pl/PLAYLISTID` | YouTube playlist |
| `ojbs://tt/VIDEOID` or `ojbs://tiktok/VIDEOID` | TikTok player |
| `ojbs://ttu/@handle` or `ojbs://ttuser/@handle` | TikTok creator profile |
| `ojbs://fb/<path>` | Facebook page or video |
| `ojbs://rd/<sub>?sort=hot` | Reddit listing |
| `ojbs://search?q=…` | Unified search, tabbed (YouTube, TikTok, Bluesky, Mastodon, Tumblr, Dailymotion, Reddit, Instagram) |
| `ojbs://platforms` | Measured capability matrix |
| `ojbs://bsky` | Bluesky Discover |
| `ojbs://bsky/search/<query>` | Bluesky post + people search |
| `ojbs://bsky/<handle>` | Bluesky profile and feed |
| `ojbs://masto` | Mastodon Discover (trending tags) |
| `ojbs://masto/tag/<tag>` | Mastodon tag timeline |
| `ojbs://masto/<acct>` | Mastodon account and statuses |
| `ojbs://tumblr` | Tumblr Discover |
| `ojbs://tumblr/tag/<tag>` | Tumblr tag search |
| `ojbs://tumblr/<blog>` | Tumblr blog RSS feed |
| `ojbs://dm` | Dailymotion Discover |
| `ojbs://dm/search/<query>` | Dailymotion search |
| `ojbs://dm/v/<id>` | Dailymotion video |
| `r/subreddit`, `@handle`, `yt:ID`, `tt:ID` | Shorthand |
| any URL or bare domain | Routed by platform |

---

## Limitations, stated plainly

1. **Platform sites cannot be framed.** `X-Frame-Options` and CSP `frame-ancestors` are
   enforced by *your browser*, not by this app. OJBS cannot and will not defeat them.
2. **Anonymous search exists on some platforms, not all.** YouTube, Bluesky, Tumblr and
   Dailymotion answer search without an account, so OJBS searches them in-app. Mastodon
   answers hashtags and accounts but not statuses. TikTok, Instagram, X, Vimeo and Threads
   do not: every keyless search request they receive is answered with an error, an empty
   payload or a login page. OJBS does not solve CAPTCHAs, does not replay cookies and does
   not sign in for you, so those open the platform with the query filled in. Calling a
   hand-off a search would be a lie, so the UI labels it as one.
3. **Feeds are limited to what is published.** YouTube channels and Reddit communities
   publish feed endpoints. Instagram, TikTok and Pinterest do not publish an anonymous
   feed at all.
4. **Comments are not available.** Every platform that has a comment API requires a token.
5. **Reddit depends on where you deploy.** Datacentre IPs are commonly blocked for
   anonymous reads. It works from residential connections, and the app says so when it
   does not work.
6. **No login state means no personalised anything.** No subscriptions, no algorithm
   recommendations, no "for you". That is the point of the app, but it is also a real
   functional difference from using the site.
7. **oEmbed is metadata, not content.** A Pinterest card is a title and an image, not the
   interactive pin. X is the same.
8. **Bluesky video plays in-tab; the rest is a hand-off.** Bluesky serves public HLS with
   MPEG-TS segments, which no browser can hand to `<video>`, so OJBS ships a small
   transmuxer (`app/hls.js`, no dependency tree) that converts the stream to fragmented MP4
   in the page. Dailymotion stays a hand-off because its CDN requires a Dailymotion
   `Referer` and `Origin` and pins CORS to its own origin — playing it would mean forging
   those headers. Mastodon, Tumblr, Vimeo, Instagram, TikTok, X and Threads are hand-offs
   for the same reason: HLS-only, framing-refused, or metadata-only. Their content is shown
   as cards with real metadata and a one-click link to the original.
9. **Threads has no anonymous surface at all.** It was measured, not assumed: the page is a
   JavaScript shell with no post payload and no oEmbed endpoint. It is listed as unsupported
   rather than half-built.
10. **Upstream endpoints change without notice.** Platforms retire or gate these regularly.
   The compatibility table records what was measured on the date in
   [docs/COMPATIBILITY.md](docs/COMPATIBILITY.md); re-run the probes there if something
   stops working.

---

## Legal and terms of use

OJBS uses only endpoints a platform publishes for public consumption — oEmbed, Atom/RSS, and
the embed surfaces intended for third-party sites. It performs no authentication bypass, no
CAPTCHA solving, no paywall circumvention, and no rate-limit evasion. It respects
`robots.txt`-style access decisions by not attacking them: when a platform refuses, OJBS
reports the refusal.

It is your responsibility to comply with each platform's terms of service and with
copyright law in your jurisdiction. OJBS displays content from the platform's own servers;
it does not download, re-host, or redistribute media. If you operate a public instance, you
are the operator of record for the traffic it generates.

---

## License

MIT — see [LICENSE](LICENSE).
