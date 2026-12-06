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
| `ytvideo` | `{ id }` |
| `ytchannel` | `{ channel }` |
| `tiktok` | `{ id }` |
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

- `ytvideo` frames the no-cookie embed and separately fetches oEmbed for the real title and
  channel name.
- `blocked` names the specific header that refused the request, per platform, and offers a
  clean hand-off.
- `search` explains that no keyless search endpoint exists and offers platform buttons plus
  `r/<query>` and `@<query>` shortcuts when the query looks like a name.

### DOM safety

There is no `innerHTML` anywhere in `app.js`. `el(tag, props, ...children)` sets text through
`textContent`, and its `html` prop is a deliberate no-op so it cannot be reintroduced by
accident. Every string that reaches the DOM — titles, authors, subreddit names, error
messages — comes from an upstream response and is therefore untrusted. Attribute values are
set as properties, which do not evaluate.

## Back end

`server.py` is a `ThreadingHTTPServer` with three jobs.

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

### 3. Normalisation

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
5. If it does none of the three, add a `blocked` branch with the specific measured reason.
   That is a valid, shipped outcome.
