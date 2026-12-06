# Deployment

## Requirements

Python **3.9+** and nothing else. No build step. The Docker image is `python:3.12-slim`
plus four files.

## Local

```bash
python server.py            # http://127.0.0.1:8000
```

If port 8000 is taken:

```bash
PORT=8080 python server.py
```

Windows PowerShell:

```powershell
$env:PORT=8080; py server.py
```

## Docker

```bash
docker build -t ojbs .
docker run --rm -p 8000:8000 ojbs
```

The container runs as an unprivileged user and binds `0.0.0.0:8000`.

## Platform-as-a-service

A `Procfile` is included, so the usual suspects work with no configuration:

| Host | What to do |
|---|---|
| **Render** | New → Web Service → point at the repo → runtime Python. Render injects `PORT`; the server reads it. |
| **Railway** | New project → deploy from repo. `Procfile` is honoured. |
| **Fly.io** | `fly launch` picks up the `Dockerfile`. Set `internal_port = 8000` in `fly.toml`. |
| **Heroku-style** | `Procfile` is honoured directly. |

The server reads `PORT` from the environment, which every one of these sets for you.

**This will not run on a static host** — Vercel static, Netlify, GitHub Pages, S3. There is a
Python process, and the API lives in it.

## Self-hosted behind a reverse proxy

The server speaks plain HTTP on purpose: TLS and compression belong to the proxy in front of
it. Bind to loopback so nothing reaches the app port directly.

```bash
HOST=127.0.0.1 PORT=8000 python server.py
```

### Caddy

```caddyfile
ojbs.example.com {
    reverse_proxy 127.0.0.1:8000
    encode zstd gzip
}
```

Caddy provisions the certificate. Done.

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name ojbs.example.com;

    ssl_certificate     /etc/letsencrypt/live/ojbs.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/ojbs.example.com/privkey.pem;

    gzip on;
    gzip_types text/css application/javascript application/json image/svg+xml;

    location / {
        proxy_pass http://127.0.0.1:8000;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_read_timeout 20s;
    }
}

server {
    listen 80;
    server_name ojbs.example.com;
    return 301 https://$host$request_uri;
}
```

> **Rate limiting and `X-Forwarded-For`.** OJBS rate-limits by the peer address it sees. Behind
> a proxy that is the proxy's address, so all users share one bucket. If you need per-user
> limits, either run one instance per client or add trusted-proxy handling in
> `RateLimiter` — and only trust the header when the peer is your own proxy, never in
> general, or a client can spoof its own limit away.

## systemd

```ini
[Unit]
Description=OJBS
After=network.target

[Service]
WorkingDirectory=/opt/ojbs
Environment=HOST=127.0.0.1
Environment=PORT=8000
ExecStart=/usr/bin/python3 /opt/ojbs/server.py
Restart=on-failure
User=ojbs

[Install]
WantedBy=multi-user.target
```

## Health checks

`GET /api/health` returns `{"ok": true, "service": "ojbs", "version": "1.0.0", "ts": …}`.
Point the platform's health check at it; it touches no upstream, so it stays green even when
a platform is refusing traffic.

## Reddit and datacentre IP blocks

This is the thing most likely to look like a bug on first deploy.

Reddit throttles and blocks **anonymous** traffic from cloud and datacentre ranges. On a
residential or corporate connection, `/api/reddit` returns real posts. On a VPS it may
return `403` or `429`, and the UI will say so with the specific status.

This is not fixable by changing a header: five different user agents, including Reddit's own
recommended `platform:app:version (by /u/user)` format, produced identical 403s in testing.
The refusal is IP-based.

Options, in order of preference:

1. **Accept it.** The app degrades honestly and every other platform still works.
2. **Run it where you actually browse.** A local instance on your own machine is the
   intended deployment for a personal tool.
3. **Register a Reddit OAuth application** and add an authenticated code path. This is
   legitimate, but it means holding a client secret server-side, so it is deliberately not
   in this version.

Do **not** add proxy rotation for this. It is rate-limit evasion, it escalates to IP-range
bans, and it is the kind of thing that makes a platform close an endpoint for everyone.

## Tuning for a small box

The defaults are conservative. On a 512 MB instance:

```bash
CACHE_MAX_ENTRIES=128 RATE_LIMIT_PER_MIN=60 MAX_UPSTREAM_BYTES=2097152 python server.py
```

On a busy instance, raise `CACHE_TTL` before raising anything else — cached oEmbed metadata
is the cheapest win available, because it removes most upstream requests outright.

## Checking a deploy

```bash
curl -s https://your-host/api/health
curl -s https://your-host/api/capabilities
curl -s "https://your-host/api/oembed?url=https://www.youtube.com/watch?v=dQw4w9WgXcQ"
curl -s "https://your-host/api/feed?type=youtube&channel=UC_x5XG1OV2P6uZZ5FSM9Ttw"
```

If health answers and oEmbed returns a title, the deploy is sound. A Reddit row returning
`424` is the documented environment behaviour, not a failed deploy.
