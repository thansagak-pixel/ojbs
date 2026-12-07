# Architecture

## Shape

Three files on the front end, one file on the back end. No bundler, no transpiler, no
framework, no dependency of any kind on either side.

```
app/index.html   markup and the SVG icon set
app/styles.css   design tokens and the component layer
app/app.js       one ES module: state, router, renderers, chrome wiring
server.py        HTTP server: static files, allowlisted upstream fetches
```

That constraint is deliberate. The whole product has to be auditable by reading it, and it
has to run on a machine with Python and nothing else.

## Front end

### State

One object, persisted to `localStorage` under `ojbs.state.v1`:

```js
{
  theme: 'dark' | 'light',
  tabs: [{ id, input, title, platform, stack, index, route }],
  activeId,
  history: [{ input, title, at }],   // capped at 400
  bookmarks: [{ input, title, at }]
}
```

Tabs persist as `{ id, title, input, platform }` only — the in-memory `stack`, `index` and
`route` are rebuilt from `input` on load. Nothing about state ever leaves the browser.

### Router

`parseInput(raw)` returns a route object. It is a pure function, which is what makes the
address bar, deep links, history entries and bookmark replay all agree with each other.

| Route kind | Shape |
|---|---|
| `home` | — |
| `search` | `{ q }` |
| `discover` | — (YouTube home) |
| `ytsearch` | `{ q }` |
| `shorts` | `{ q? }` |
| `ytch` | `{ channel }` |
| `playlist` | `{ id }` |
| `ytvideo` | `{ id }` |
| `ytchannel` | `{ channel }` |
| `tiktok` | `{ id }` |
| `ttuser` | `{ user }` |
| `facebook` | `{ target }` |
| `reddit` | `{ sub, sort }` |
| `oembed` | `{ url, platform }` |
| `blocked` | `{ url, platform }` |

Input is accepted in four dialects, all normalised to the same objects:

1. `ojbs://` routes — `ojbs://yt/ID`, `ojbs://rd/popular?sort=top`.
2. Shorthand — `r/popular`, `@handle`, `yt:ID`, `tt:ID`.
3. Absolute URLs — routed by host and path shape.
4. Bare domains — `youtube.com/watch?v=ID` is prefixed with `https://` and routed.

`HEAD_ALIAS` maps verbose spellings onto canonical route heads, so `ojbs://reddit/r/popular`
and `ojbs://rd/popular` land in the same place. Canonical emit stays short; input stays
forgiving.

`routeToInput(route)` is the inverse and is what the address bar displays. Round-tripping is
tested by construction: every `routeToInput` output must parse back to an equal route.

### Renderers

`RENDERERS` is a map from route kind to a function returning a DOM node (or a promise of
one). A renderer may set `data-title` on the node it returns; `renderActive` uses that to
update the tab label, so a slow metadata fetch refines the title after the page has already
appeared. `renderActive` also sets a provisional title from `titleFor(route)` immediately,
which is why a tab never shows the previous page's label.

Rendering is where the honesty lives. Each renderer states what it is doing:

- `ytvideo` frames the no-cookie embed, fetches oEmbed for the real title and channel name,
  then appends an **Up next** shelf from `/api/yt/related`. A failed related fetch removes the
  shelf instead of leaving a broken one behind.
- `discover` builds YouTube's home surface from `/api/yt/discover` and states in the page why
  it is a topic grid and not a personalised feed. There is no signed-out home feed to show, and
  inventing one would be the exact fabrication this project refuses.
- `ytsearch`, `ytch` and `playlist` each render a real result grid from their own endpoint and
  fall back to a named empty state rather than an empty page.
- `shorts` renders a scroll-snapped vertical column of `youtube-nocookie` frames, one per
  Short, capped at twelve so a large response does not create twelve live players.
- `ttuser` with no handle renders cross-creator discovery: four creator embeds are fetched in
  parallel, each failure is swallowed so one dead handle cannot blank the page, and the real
  captions are listed under their creator. It parses nothing itself: the server returns resolved video ids and oEmbed metadata,
  and the renderer builds a creator header plus a grid of the official vertical player. With no
  handle in the route it renders a chooser instead of a broken page.
- `search` runs a live YouTube search in-app at the top, then lists the other platforms as
  hand-offs underneath, with a stated reason for each. YouTube is the only platform that
  answers a keyless search, so it is the only one that gets an in-app result list.
- `blocked` names the specific header that refused the request, per platform, and offers a
  clean hand-off.
- `bskyhome`, `bskysearch` and `bskyprofile` share `socialCard` and `socialFeed`. Search runs
  the people query and the post query in parallel into two hosts, so a slow one does not hold
  the other. A profile draws its banner through `style.backgroundImage` on an `https://`-only
  URL rather than through a `style` attribute, so upstream text cannot become CSS.
- `mastohome`, `mastotag` and `mastoacct` use the same card. The home page states on the page
  that signed-out search is hashtags-and-accounts only; the search tab repeats it.
- `tumblrhome`, `tumblrsearch` and `tumblrblog` render the same card with tags as chips.
- `dmhome`, `dmsearch` and `dmvideo` render a video grid and a watch page. The watch page says
  why playback hands off instead of framing a player that will not load.
- `vimeo` renders one metadata card and the same explanation.
- `platforms` fetches `/api/capabilities` and draws the measured matrix. Rows that resolve open
  their platform; rows that do not are inert. The value cells are coloured by state, so the
  table reads at a glance without hiding a "none".

### Platform skins

Each route kind maps to a platform through `APP_OF`, and `renderActive` writes that value to
`data-app` on `<body>`. Everything else is one CSS ruleset:

```css
body[data-app="youtube"] { --accent: #ff0033; --accent-2: #ff5a76; }
body[data-app="tiktok"]  { --accent: #25f4ee; --accent-2: #fe2c55; }
body[data-app="reddit"]  { --accent: #ff4500; --accent-2: #ffb000; }
```

Because the accent tokens are inherited, the search bar, chips, card hover, tab underline and
player frame all take the platform's colour without a single conditional in JavaScript. The
shell stays one code path; only the paint changes. That is what keeps "feels like YouTube" and
"feels like TikTok" from turning into two applications that have to be maintained in parallel.

The platform switcher in the header renders only surfaces that resolve anonymously — YouTube,
Shorts, TikTok creators, Reddit. Listing Instagram there would be an invitation to a dead page,
so it is not listed.

### DOM safety

There is no `innerHTML` anywhere in `app.js`. `el(tag, props, ...children)` sets text through
`textContent`, and its `html` prop is a deliberate no-op so it cannot be reintroduced by
accident. Every string that reaches the DOM — titles, authors, subreddit names, error
messages — comes from an upstream response and is therefore untrusted. Attribute values are
set as properties, which do not evaluate.

### Client-side transmux
Bluesky publishes video as HLS whose segments are MPEG-TS (`video/mp2t`, first byte
`0x47`). There is no progressive file anywhere on that host — `<dir>/video.mp4` answers 404
for every variant — and neither Chrome nor Firefox will feed MPEG-TS to `<video>`, while
Media Source Extensions refuses it outright. So `app/hls.js` demuxes the transport stream
and re-muxes the elementary streams as fragmented MP4.

It runs **in the page, not on the server**. Bluesky's manifest and segments are served with
`Access-Control-Allow-Origin: *`, so the browser can read them directly, and keeping the
work here means not one byte of video passes through OJBS — which is what the project
already promises.

`hls.js` is a classic script, not a module, so it loads ahead of the `type="module"` app and
exposes `window.OJBSHLS`. It has five layers:

1. **Playlist parsing.** A master playlist is a variant list; a variant playlist is a
   segment list. The parser tracks which one it is reading, because a segment URI after
   `#EXTINF` must not be mistaken for a variant URI. Variants resolve against the master's
   directory, segments against the variant's.
2. **TS demuxer.** One pass over the 188-byte packets. PAT gives the PMT PID, the PMT gives
   the elementary PIDs and stream types (`0x1b` H.264, `0x0f` AAC), and the PES layer
   accumulates whole access units with their presentation timestamps. The PES header's
   `PES_packet_length` trims the transport stream's byte stuffing, which would otherwise
   reach the decoder.
3. **H.264 Annex-B to AVCC.** Start codes are replaced with 32-bit lengths, SPS and PPS are
   lifted out for the `avcC` record, and access unit delimiters are dropped. Unit boundaries
   are the recorded start-code positions, not a backwards scan over zeros.
4. **AAC out of ADTS.** The 7- or 9-byte ADTS headers are stripped to raw access units, and
   the audio specific config is derived from the first frame's sampling index.
5. **fMP4 muxer.** `moov` is written once from the first segment; every segment after it
   contributes a `moof`/`mdat` pair whose `trun` carries per-sample duration, size and
   flags. Box sizes are fixed, so the moof length is known before it is written and each
   `trun`'s data offset is computed analytically rather than patched afterwards.

Three details are load-bearing, and each one silently breaks Media Source when wrong:

- `trex` is a **full box**. Written as a plain box, its `track_ID` lands where the parser
  reads the version and the entire init segment is refused.
- `tkhd` version 0 carries a **32-bit** duration. A 64-bit one shifts layer, volume and the
  matrix by four bytes.
- `stsz` is not a single-count table: it needs `sample_size` and `sample_count`.

Width and height come from the sequence parameter set, including the cropping rectangle,
rather than from the playlist's `RESOLUTION` tag — a variant is allowed to omit that tag,
and a 0×0 sample entry is not a valid init segment.

The player attaches a `MediaSource` only when the reader presses play, appends one segment
at a time with a short lookahead, and evicts behind the playhead so a long clip cannot grow
without bound. Failures are named: a dead playlist, a refused codec and a missing player
script each produce a different message, and the original post stays one click away.

Dailymotion is deliberately absent. Its CDN answers only to a request carrying both a
Dailymotion `Referer` and a Dailymotion `Origin`, and pins `Access-Control-Allow-Origin` to
its own origin, so playing it here would mean forging those headers to defeat hotlink
protection. The measured matrix is in `COMPATIBILITY.md`.

## Back end

`server.py` is a `ThreadingHTTPServer` with four jobs.

### 1. Static files

Serves `APP_DIR` with a `normpath`-and-prefix check that rejects traversal, and falls back to
`index.html` so deep links work. Markup and scripts are served `no-cache` so a deploy takes
effect immediately; only immutable art gets a long cache.

### 2. An allowlist, not a proxy

This is the security-critical part. Upstream fetching is driven by three tables — one for
feeds, one for JSON, one for channels — each mapping a hostname to compiled path regexes:

```python
FEED_HOSTS = {
  'www.youtube.com': [re.compile(r'^/feeds/videos\.xml$')],
  'www.reddit.com':  [re.compile(r'^/r/[A-Za-z0-9_]{1,64}/(hot|new|top|rising)\.rss$'), …],
  …
}
```

`check_host(url, table)` builds the URL server-side from validated components, then asks the
table whether that exact host is present and whether its path matches one of the patterns.
Anything else raises a 403 before a socket is opened. **There is no parameter that takes a
URL.** A caller can choose a subreddit name, a sort order, a channel ID or an oEmbed target
host — each of those is separately regex-constrained — and that is the entire request surface.

### 3. Anonymous platform clients

Two upstreams are not allowlist lookups and get their own named client, because the URL is
fully determined by the server and takes nothing from the caller.

**Innertube.** YouTube's web client calls `POST /youtubei/v1/{search,next,browse,navigation/resolve_url}`
with a public web key, a client name and a version. Every one of those is a literal in
`server.py`; the endpoint name is checked against `YT_ENDPOINTS` before the URL is built, so no
caller input can reach the host, the path or the key. The request body is a dict the server
assembles from a validated id or query.

```python
YT_INNERTUBE       = 'https://www.youtube.com/youtubei/v1/'
YT_WEB_KEY         = 'AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8'   # in every youtube.com page
YT_CLIENT_VERSION  = '2.20250601.00.00'
YT_ENDPOINTS       = {'search', 'next', 'browse', 'navigation/resolve_url'}
```

`fetch_innertube()` posts, decompresses gzip, enforces the same byte cap as every other fetch,
and maps upstream trouble onto the app's own status codes: 424 when the platform refuses,
504 when it times out, 502 when it sends something that is not JSON. The front end therefore
never has to parse a platform-specific error.

Three tile shapes come back from these endpoints and all three are read: `videoRenderer` on
search, `lockupViewModel` on channel and playlist surfaces, `shortsLockupViewModel` on Shorts.
Walking one shape and ignoring the others is why a channel returned `items: []` during
development while the same payload held thirty-three real videos.

**YouTube suggestions.** `suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=` is
public, keyless and returns plain JSON: `[query, [suggestion, ...]]`. `yt_suggest` quotes the query
with `safe=""`, checks the host against `SUGGEST_HOSTS`, and takes at most ten non-empty strings
from `payload[1]`. `/api/yt/suggest` clamps the term to 120 characters, short-circuits terms under
two characters to an empty list, and caches under `yt:suggest:<term>`. The client debounces input
and cancels in-flight requests, so a fast typist issues one request per pause, not one per key.

**TikTok creator embed.** `https://www.tiktok.com/embed/@user` is server-rendered and names its
own public video ids, profile counts and captions. `tiktok_profile` slices 60 KB starting at
`"videoList":[`, pairs each `"id":"<15–25 digits>"` with the `"desc":"…"` that follows it within
400 bytes, then sweeps the whole document for ids the slice missed so order is preserved and no
video is dropped. Captions are truncated to 280 characters; a video without a nearby description
keeps an empty string rather than borrowing a neighbour's. Profile counts, nickname, signature,
avatar and the verified/private flags are read from the same blob with `_json_field`/`_json_flag`.
`api_tiktok_user` fetches the embed, parses it, and merges oEmbed display metadata on top. The route is checked against
`EMBED_HOSTS` and the handle against `TIKTOK_USER_RE`, so the host and the path are both fixed
before the request exists.

**Bluesky.** `api.bsky.app/xrpc/` serves four public reads: `app.bsky.feed.searchPosts`,
`app.bsky.actor.searchActors`, `app.bsky.actor.getProfile` and `app.bsky.feed.getAuthorFeed`.
The method name is chosen in code and the path shapes live in `BSKY_HOSTS`, so the host and
path are fixed before the request exists; only the query string carries caller input, and it is
URL-encoded. Worth knowing: the documented alias `public.api.bsky.app` answers **403** to
`searchPosts`, which is why the working host is the one hard-coded. `bsky_post` flattens a
`postView` into one row — text, author, handle, avatar, counts, and the first image, video
playlist or external thumb depending on the embed `$type` — so search and author feeds render
through the same card.

**Mastodon.** `mastodon.social` serves the standard public API. `MASTO_HOSTS` pins
`accounts/lookup`, `accounts/{id}/statuses`, `timelines/tag/{tag}` and `trends/tags`; the
account id is validated as digits before it is interpolated into the path, and the tag is
restricted to `[A-Za-z0-9_]` so it cannot escape the segment. Status HTML is reduced to text by
`strip_html`, which turns block breaks into newlines *before* stripping tags and unescapes
entities last. Signed-out `/api/v2/search` returns accounts and hashtags only, so no status
search is offered.

**Tumblr.** Two surfaces, two parsers. `/<blog>.tumblr.com/rss` is RSS 2.0; the blog name is
checked against `TUMBLR_BLOG_RE` and the resulting hostname against `TUMBLR_RSS_HOST_RE`, which
is how a dynamic subdomain is allowlisted without opening the whole domain. `www.tumblr.com/search/<tag>`
ships its results inside the React Query dehydrated state, so `_json_after` finds `"pages":` and
runs `json.JSONDecoder().raw_decode` from the value's first byte — a regex would break on the
nested, escaped payload. Each item's NPF `content` blocks are walked for `text` and `image`
media, which is where the captions and images actually live.

**Dailymotion.** `api.dailymotion.com/videos` and `/video/{id}` need no key. The id is checked
against `DM_ID_RE` and the channel against `DM_CHANNEL_RE`; the field list is a literal, so a
caller cannot ask the API for arbitrary fields. Playlists need auth and are not offered.

**Vimeo.** `vimeo.com/api/oembed.json` is the only reachable surface. `/api/vimeo` accepts only a
`vimeo.com` video URL, rebuilds the canonical `https://vimeo.com<path>` itself, and hands that to
`VIMEO_HOSTS`. No caller-supplied host ever reaches `fetch`.

None of these clients forwards a cookie, keeps a session, or accepts a caller-supplied URL.
They are the same trust boundary as the allowlist, expressed as a literal plus a validator
instead of a table entry.

### 4. Normalisation

`parse_feed` converts both Atom and RSS into one item shape, so the front end has a single
contract:

```js
{ id, videoId, channelId, title, link, author, published, thumbnail, summary }
```

`normalise_reddit` produces the same shape from a listing, adding `score`, `comments`,
`subreddit` and `external`. Renderers therefore do not know or care which endpoint answered.

### Operational behaviour

- **Cache.** `TTLCache`, keyed by upstream URL, default 300 s, 512 entries, evicting the
  oldest third at capacity. Protects both the platform and the operator's quota.
- **Rate limit.** Fixed 60-second window per client IP, default 180 requests. Rejects with
  429 and a `Retry-After`.
- **Byte cap.** `MAX_UPSTREAM_BYTES` (4 MiB) is enforced while reading, not after, so a
  hostile or broken upstream cannot exhaust memory.
- **No redirects followed.** A 3xx from upstream is surfaced, not chased. Following redirects
  is how an allowlist becomes an open proxy.
- **No cookies upstream.** The client's `Cookie` header is discarded; the server sends none.
  There is no ambient session to steal or leak.
- **Quiet logs.** `log_message` records method, path and status but never the query string,
  because the query string holds what the user is looking at.

## Adding a platform

1. Probe it. Find out whether `/embed/` sends framing headers, whether an oEmbed exists,
   whether it sends CORS, and whether a feed exists. Record the result in
   `docs/COMPATIBILITY.md` before writing code.
2. If it frames, add a renderer that builds the iframe. No server change is needed.
3. If it publishes metadata, add its host to `OEMBED_PROVIDERS` and a `routeForUrl` branch.
4. If it publishes a feed, add the host and path patterns to `FEED_HOSTS` **and nothing
   else** — never widen an existing pattern to cover it.
5. If it has an anonymous JSON API, write a named client the way `fetch_innertube` and
   `api_tiktok_user` are written: the host and path are literals or table lookups, the caller
   supplies only a validated id or query, and the endpoint set is closed. Do not generalise it
   into a URL-taking helper, however convenient that looks.
6. If it does none of the four, add a `blocked` branch with the specific measured reason.
   That is a valid, shipped outcome — Instagram and TikTok search both ship that way.
