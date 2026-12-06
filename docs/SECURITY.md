# Security model

## What OJBS never touches

- **No passwords.** There is no login form, no credential field, no auth endpoint. The
  server has no route that accepts a username or password, so it cannot store or leak one.
- **No session tokens.** The upstream user agent string is OJBS's own. The server sends no
  cookies to a platform and discards the `Cookie` header sent by the browser.
- **No API keys.** Every endpoint OJBS calls is keyless and public. There is no secret in
  this repository and no secret needs to be configured. `.env` is gitignored so that a
  future operator who adds one does not commit it by reflex.
- **No third-party code.** Four same-origin files. No CDN, no analytics, no fonts, no
  scripts from any platform domain, nothing to trust at runtime beyond the Python standard
  library.

## Server-side request forgery

The classic failure mode for "browse any site" software is a proxy that takes a URL. OJBS
does not have one. The request surface is a set of named parameters:

| Parameter | Constraint |
|---|---|
| `url` (oEmbed) | Host must be in `OEMBED_PROVIDERS`; the request is rebuilt to the provider's template. |
| `channel` (feed) | `@handle`, `channel/UC…`, `c/name`, or a bare `UC…` ID, then the URL is built server-side. |
| `sub`, `sort` (reddit) | Subreddit `^[A-Za-z0-9_+]{1,64}$`; sort is one of four literals. |
| `handle` (channel) | Handle regex, then a fixed YouTube URL. |

`check_host` then re-validates the fully-built URL against a host allowlist and a per-host
path regex before any socket is opened. A URL is never taken from the caller and never
followed. Redirects are refused, not chased — otherwise a permissive 302 upstream would
turn the allowlist into a hole. Only `https` is permitted. URL length is capped at 2048
characters. Response bodies are capped at 4 MiB, counted while reading.

Three layers, then: constrained parameter, rebuilt URL, allowlist check. A crafted value
that passes one has to pass all three.

## Cross-site scripting

Every string the UI displays can originate from a platform's response — a video title, an
author name, a subreddit name, an error message. All of it is treated as untrusted.

- No `innerHTML` anywhere in `app.js`. `el()` writes `textContent`.
- The `html` property on `el()` is an intentional no-op, so the escape hatch does not exist.
- Link and iframe URLs are built with `encodeURIComponent` on the interpolated part.
- oEmbed HTML from providers is never injected — OJBS renders the fields it wants (title,
  author, thumbnail) rather than the provider's markup blob.

## Response headers

Set on every response: `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
`X-Frame-Options: SAMEORIGIN`.

`no-referrer` matters here: without it, opening a result in a new tab would tell the
platform which in-app page you came from. With it, they learn nothing.

## Privacy

- Browsing state is `localStorage` on the user's own device. There is no server endpoint
  that receives it.
- The request log omits the query string, so the operator does not accumulate a record of
  what users looked at. What they will see in the log is `GET /api/reddit 200`, not
  `GET /api/reddit?sub=topic_of_interest`.
- Client IP is used only for rate limiting, in memory, and is not persisted.
- `navigator.storage.persist()` is requested so the browser is less likely to evict the
  user's bookmarks.

## Denial of service

Per-IP rate limiting (`RATE_LIMIT_PER_MIN`, default 180) with a 429 and `Retry-After`.
Request bodies are never read, so there is no request-body attack surface. The upstream byte
cap and the 12-second timeout bound how long one request can occupy a thread, and
`ThreadingHTTPServer` with daemon threads is bounded in practice by those two limits.

A public instance behind a CDN or reverse proxy should set `HOST` to the loopback or private
interface and let the proxy terminate TLS — see `docs/DEPLOYMENT.md`.

## Content and legal boundary

OJBS performs no authentication bypass, no CAPTCHA solving, no paywall circumvention, and no
rate-limit evasion. It calls only endpoints a platform publishes for public consumption and
it reports refusals rather than defeating them. Where a platform forbids framing, the header
is honoured. The reasoning is documented in `docs/COMPATIBILITY.md`.

## Reporting

Open an issue at <https://github.com/thansagak-pixel/ojbs/issues>. For anything that would
let one user reach another user's data or run code in another origin, say so in the issue
title and keep the detail in the issue body — this app keeps no user data to leak, but the
server process is still worth protecting.
