# Slyng Production Deployment

How slyng.gg itself is deployed: on Dokploy behind Cloudflare, with uploads in Cloudflare R2. To host your own, start with [docs.slyng.gg/hosting](https://docs.slyng.gg/hosting), which has the steps, every setting, backups and upgrades. This file keeps the details and lessons of this one setup.

---

## Architecture

```
Browser → Cloudflare → Traefik (Dokploy) → Docker containers
```

| Container | Port | Domain |
|-----------|------|--------|
| slyng (SPA, sirv) | 5174 | app.slyng.gg |
| slyng-api (NestJS) | 5175 | app.slyng.gg/api, app.slyng.gg/ws |
| slyng-api (bots over gRPC) | 5179 | app.slyng.gg/slyng.bot.v1.Bot |
| slyng-worker (exports and imports) | none | calls slyng-api on 5178, internal only |
| slyng-landing (public site, optional) | 5176 | slyng.gg |
| slyng-docs (documentation, optional) | 5177 | docs.slyng.gg |
| surrealdb | 8000 | internal only |
| livekit | 7880 | lk.slyng.gg |

---

## Cloudflare Setup

### DNS Records

| Type | Name | Content | Proxy |
|------|------|---------|-------|
| A | `app` | `<server-ip>` | Proxied |
| A | `@` | `<server-ip>` | Proxied (only for the public site) |
| R2 | `s3` | created by R2 when you connect the domain | Proxied |
| A | `lk` | `<server-ip>` | DNS only (grey cloud) |
| A | `*` | `<server-ip>` | Proxied |

`s3` must not exist as an ordinary record before R2 connects it.

### SSL/TLS

- **Encryption mode**: Full (Strict)
- **Edge Certificates → Always Use HTTPS**: On
- **Minimum TLS Version**: 1.2

### Security

- **Bot Fight Mode**: OFF. Free plan Bot Fight Mode can't be skipped per-path. It blocks server-to-server API calls and S3 presigned uploads. The API has its own auth.
- **WAF Custom Rule** (optional, useful if upgrading to Pro):
  - Name: `Allow platform APIs`
  - Expression: `(http.request.uri.path contains "/api/platform/")`
  - Action: Skip all WAF components

### gRPC

Turn on **Network → gRPC** for the domain. Bots connect over gRPC, and without this Cloudflare answers them with an error. The app itself works either way.

### LiveKit

`lk.slyng.gg` must be **DNS only** (grey cloud). LiveKit needs direct UDP for WebRTC media. Cloudflare proxy would force TCP fallback.

---

### R2

1. Create the bucket (`slyng`) and connect `s3.slyng.gg` to it as a custom domain. Keep the `r2.dev` URL off.
2. **Add this WAF custom rule before the first upload.** A custom domain makes every object in the bucket readable, including private library files. Slyng only means paths containing `/public/` to be public:
   - Expression: `(http.host eq "s3.slyng.gg" and not http.request.uri.path contains "/public/")`
   - Action: Block
3. Set the bucket's CORS policy, so the web, desktop and phone apps can upload. Replace the first origin with your own domain and keep the `tauri` ones, which are the addresses the desktop and phone apps send:
   ```json
   [
     {
       "AllowedOrigins": [
         "https://app.slyng.gg",
         "tauri://localhost",
         "http://tauri.localhost",
         "https://tauri.localhost"
       ],
       "AllowedMethods": ["GET", "PUT", "HEAD"],
       "AllowedHeaders": ["*"],
       "ExposeHeaders": ["ETag"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```
4. Create an API token with **Object Read & Write** on this bucket only. Slyng needs no admin access.

Uploads go straight to `<account-id>.r2.cloudflarestorage.com`; `s3.slyng.gg` only serves files.

---

## Server Firewall

Open these ports for LiveKit:

| Port | Protocol | Purpose |
|------|----------|---------|
| 7880 | TCP | LiveKit signaling |
| 7881 | TCP | RTC TCP fallback |
| 50000-50100 | UDP | WebRTC media |

---

## Dokploy Setup

### Compose Project

- Point at the Slyng repo
- Compose file: `docker-compose.prod.yml`
- Turn autodeploy off, or watch only `docker-compose.prod.yml` and `docker/prod/livekit.yaml`. The server uses prebuilt images, so a push to the source has nothing to deploy. To ship a release, set `SLYNG_VERSION` and press Deploy.

### Domain Routing

| Service | Host | Path | Port | HTTPS |
|---------|------|------|------|-------|
| slyng | app.slyng.gg | / | 5174 | Yes |
| slyng-api | app.slyng.gg | /api | 5175 | Yes |
| slyng-api | app.slyng.gg | /ws | 5175 | Yes |
| slyng-api | app.slyng.gg | /.well-known/syr | 5175 | Yes |
| slyng-api | app.slyng.gg | /.well-known/did | 5175 | Yes |
| livekit | lk.slyng.gg | / | 7880 | Yes |
| slyng-landing | slyng.gg | / | 5176 | Yes |
| slyng-docs | docs.slyng.gg | / | 5177 | Yes |

The last two rows are only for the public site. They are off by default: set `COMPOSE_PROFILES=landing` to start them, or add `landing` to the list if you already use `minio`.

**Important**: Path must be `/api` not `/api/*`. Traefik uses `PathPrefix`, not globs.

**`.well-known` routing**: the `/.well-known/syr` + `/.well-known/did` prefixes
are the syr federation discovery endpoints (instance manifest, per-DID
manifests, DID documents) served by the API at the site root — required for
slyng's local identity provider. They must route to slyng-api, not the SPA.
Do NOT route all of `/.well-known` — ACME HTTP-01 challenges and other
well-known consumers may need the default handling.

**Bots over gRPC**: bots connect to `app.slyng.gg` on port 443, and Traefik
passes `/slyng.bot.v1.Bot` on to port 5179 of slyng-api. That needs HTTP/2
without TLS (`h2c`) behind Traefik, which a domain in Dokploy can't be set to,
so the route is in the labels of `docker-compose.prod.yml`. Don't add it as a
domain. Dokploy's own domains for slyng-api keep working next to it.

- Set `BOT_GRPC_HOST` if your app isn't at `app.slyng.gg`.
- Set `BOT_GRPC_ROUTER` to another name if two Slyngs share one Traefik.
- The certificate is the one Traefik already has for the app's domain.
- slyng-api has to be on Dokploy's network, which it is as soon as it has a domain.

To check it, `curl` should print `grpc-status: 16`, which means no token was sent:

```
printf '\0\0\0\0\0' | curl -sS --http2 -D - -o /dev/null --data-binary @- \
  -H 'content-type: application/grpc' -H 'te: trailers' https://app.slyng.gg/slyng.bot.v1.Bot/GetMe
```

---

## Prebuilt images

`.github/workflows/docker.yml` builds the production images on GitHub and pushes them to GHCR, so the server does not have to:

| Trigger | Tags on `slyng`, `slyng-api`, `slyng-worker`, `slyng-landing` and `slyng-docs` under `ghcr.io/syr-is/` |
|---|---|
| Pull request to `main` | `pr-<number>` (pull requests from forks build but do not push) |
| Published release `v1.2.3` | `1.2.3`, `1.2`, `latest` |
| Published prerelease `v1.2.3-rc.1` | `1.2.3-rc.1` |

Release tags must be semver, or the release build has no tag to push. Every tag covers `linux/amd64` and `linux/arm64`.

The app images are not tied to a domain: the SPA calls its API on the same origin, and everything else is read from the environment at runtime.

`docker-compose.prod.yml` pulls these images and never builds. `SLYNG_VERSION` picks the version (default `latest`); pin it, for example `SLYNG_VERSION=1.4.2`, and change it to upgrade or roll back. The packages must be public, or the server needs a GHCR login. Versions from before `slyng-worker` existed have no image for it, so to go back to one of them, use the Compose file of that version too.

---

## Account exports and imports

When somebody exports their account or brings one in, the API puts a job in the database and `slyng-worker` does it. The person sees how far it is and how long it will take. Chat stays fast meanwhile, because the work happens in another container with its own limits.

One worker runs by default, and nothing has to be configured. These change how much it does at once:

| Variable | Default | What it does |
|---|---|---|
| `WORKER_JOBS` | `2` | People each worker serves at the same time, each on a thread of its own |
| `WORKER_REPLICAS` | `1` | How many workers run |
| `WORKER_CPUS`, `WORKER_MEMORY` | `1`, `512M` | The most each worker may use |
| `ACCOUNT_FILE_MAX_BYTES` | `2147483648` (2 GB) | The biggest file people can import |

If people wait in the queue, raise `WORKER_JOBS` first, together with `WORKER_CPUS` and `WORKER_MEMORY`. Add replicas to have a spare when one stops, or once a single worker is using all it may. Workers share the queue in the database, so they need no setup to work together. If one stops halfway, its jobs start again on another.

- **Port 5178 is internal.** Workers call the API on it, over the Compose network. Don't publish it or give it a domain. It has no encryption of its own, and the password for it is derived from `SURREALDB_PASS`.
- **Disk space.** Files are put together in the worker's `/tmp`. Leave room for the biggest one times the number of jobs running at once.
- **Storage.** Finished exports sit in the bucket under `transfers/` for a day and are then removed. They hold people's accounts, so that path must not be public. The WAF rule above and the MinIO policy already keep it private.
- **Updating.** A worker that is told to stop gives its jobs back, and the next one picks them up.

---

## Environment Variables

> **Required in production.** The API refuses to start or fails at request
> time without these, and `docker-compose.prod.yml` now fails the deploy by
> name rather than letting them default:
>
> | Variable | Why | Generate |
> |---|---|---|
> | `PLATFORM_DELEGATE_SECRET` | Unlocks the local-IdP delegate key. Missing or shorter than 32 chars produced `500 Registration failed` on the observed deployment while unrelated routes continued to serve, which obscured the configuration error. | `openssl rand -hex 32` |
> | `SLYNG_JWT_SECRET` | Signs issued tokens. `IdpJwtService.getSecret()` throws outright when `NODE_ENV=production`. | `openssl rand -hex 32` |
>
> Both are length-checked at boot (`assertSecrets` in `main.ts`): under 32 chars, the process refuses to start. Compose's `${VAR:?}` cannot do this — it rejects unset and empty values only, so `SLYNG_JWT_SECRET=x` would otherwise deploy cleanly as a one-character signing key.
>
> Strongly recommended: `SLYNG_SESSION_SECRET` and `SLYNG_STATE_SECRET`.
> Unset, both fall back to a **per-process random**, so OAuth state and
> issued tokens are invalidated by every restart — including every deploy.
>
> **These have to be in the compose `environment:` block, not just in the
> deployment environment.** They were absent from it for a while, so setting
> them in Dokploy did nothing: the container never received them. If you add
> a variable the API reads, add it in both places. To check for drift:
>
> ```bash
> # Reads every `config.get('X')` AND `process.env.X`, collapsing whitespace
> # first — chained calls span lines, which is how KLIPY_WEB (the key that
> # enables the GIF picker) hid from a line-based grep.
> python3 - <<'EOF'
> import re, pathlib
> api = {}
> for f in pathlib.Path('apps/slyng/api/src').rglob('*.ts'):
>     if f.name.endswith('.test.ts'): continue
>     flat = re.sub(r'\s+', ' ', f.read_text(errors='ignore'))
>     for m in re.finditer(r"config\s*\.\s*get\s*(?:<[^>]*>)?\s*\(\s*'([A-Z0-9_]+)'", flat):
>         api[m.group(1)] = 1
>     for m in re.finditer(r"process\s*\.\s*env\s*(?:\.\s*([A-Z0-9_]+)|\[\s*'([A-Z0-9_]+)')", flat):
>         api[m.group(1) or m.group(2)] = 1
> compose = set(re.findall(r'^      - ([A-Z0-9_]+)=',
>     re.search(r'  slyng-api:.*?(?=\n  slyng:)', open('docker-compose.prod.yml').read(), re.S).group(0), re.M))
> example = set(re.findall(r'^#? *([A-Z0-9_]+)=', open('.env.example').read(), re.M))
> print('read by API, NOT passed by compose :', sorted(set(api) - compose) or 'none')
> print('read by API, NOT in .env.example   :', sorted(set(api) - example) or 'none')
> print('in compose, never read by the API  :', sorted(compose - set(api)) or 'none')
> EOF
> ```
>
> All three must be empty. The third catches the opposite drift — a variable
> still passed in after the code stopped reading it, which is how
> `SYR_INSTANCE_URL` lingered in both compose files and this document long
> after the local IdP replaced it.


```env
NODE_ENV=production
PUBLIC_URL=https://app.slyng.gg

SURREALDB_URL=ws://surrealdb:8000/rpc
SURREALDB_NAMESPACE=slyng
SURREALDB_DATABASE=slyng
SURREALDB_USER=root
SURREALDB_PASS=<openssl rand -base64 32>

SLYNG_API_PORT=5175

S3_PROVIDER=r2
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_BUCKET=slyng
S3_REGION=auto
S3_ACCESS_KEY_ID=<R2 token access key id>
S3_SECRET_ACCESS_KEY=<R2 token secret access key>
S3_PUBLIC_URL=https://s3.slyng.gg

LIVEKIT_API_KEY=<openssl rand -hex 12>
LIVEKIT_API_SECRET=<openssl rand -base64 32>
LIVEKIT_URL=ws://livekit:7880
LIVEKIT_PUBLIC_URL=wss://lk.slyng.gg
LIVEKIT_NODE_IP=<server-public-ip>
```

### Running without R2

Set `COMPOSE_PROFILES=minio`, `S3_PROVIDER=minio`, `S3_ENDPOINT=http://minio:9000`, `S3_REGION=us-east-1`, `S3_PUBLIC_URL=https://s3.slyng.gg/slyng`, and route `s3.slyng.gg` to `minio` on port 9000. For MinIO the S3 credentials double as `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` (set on the compose service; the password must be ≥8 chars). They're internal between the API and MinIO — only `s3.slyng.gg` (the S3 API on 9000) is exposed externally. Keep the MinIO console (9001) private.

---

## Gotchas / Lessons Learned

### MinIO

- **Root creds = app S3 creds**. `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` are set to `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` on the compose service (`MINIO_ROOT_PASSWORD` must be ≥8 chars).
- **The app owns setup**. `ObjectStoreService` (`apps/slyng/api/src/storage/`) creates the bucket and applies the anonymous public-read policy (`s3:GetObject` on `uploads/did:syr:*/…/public/*`) via the native `minio` client at API startup — no `s3_config.json`, no init container.
- **CORS** is handled natively by MinIO's `MINIO_API_CORS_ALLOW_ORIGIN` env (set from `S3_CORS_ORIGINS`); the app does not issue `PutBucketCors` for MinIO.
- **AWS SDK checksum workaround**: the S3 clients set `request/responseChecksumCalculation: 'WHEN_REQUIRED'` — MinIO rejects the SDK v3 default checksum headers, which otherwise break presigned browser PUTs.
- **Healthcheck**: `curl -f http://localhost:9000/minio/health/live`.
- **Switch back to SeaweedFS**: set `S3_PROVIDER=seaweedfs` and uncomment the `seaweedfs` service in `docker-compose.yml`.

### SvelteKit SPA (adapter-static)

- Served by `sirv-cli` (not nginx, not adapter-node).
- **Healthcheck must use `0.0.0.0`** not `localhost`. Alpine resolves `localhost` to IPv6 `::1`, but sirv only binds IPv4.
- The static build contains no instance URL. The Dockerfile accepts `PUBLIC_URL` and `SLYNG_API_URL` as build args, but the web source reads neither. Set `PUBLIC_URL` on `slyng-api`, which reads it at runtime.

### pnpm Workspace in Docker

- Must add `inject-workspace-packages=true` to `.npmrc` in deps stage.
- After building workspace packages (types, ui), must run `pnpm install` again so injected copies in `node_modules` get the built `dist/` directories.
- All workspace package.json files must be copied in the deps stage, even if the target app doesn't directly depend on them (root package.json may reference them).

### Presigned S3 URLs

- **Do NOT include `ContentLength` in `PutObjectCommand`** when generating presigned URLs. Cloudflare modifies Content-Length headers, breaking the signature. Only `host` should be in `SignedHeaders`.
- Presigned URLs are signed by the `publicClient`. On R2 that is `S3_ENDPOINT` (custom domains reject signed requests); on MinIO it is the origin of `S3_PUBLIC_URL`, because the browser cannot reach `http://minio:9000`. Server-side verification (HeadObject) always uses the internal client.

### LiveKit

- **Cannot use `network_mode: host`** with Dokploy. Dokploy injects its own network, which conflicts. Use explicit port mappings instead.
- **Keep the UDP port range small** (50000-50100, not 50000-60000). Docker creates a proxy process per port mapping; 10k ports locks up Docker on small VMs.
- The key comes from the `LIVEKIT_KEYS` env var, which the compose file fills in. `livekit.yaml` has none, so there is no default that could stay behind.
- `LIVEKIT_NODE_IP` must be the server's public IP so ICE candidates are routable.

### Cloudflare + Server-to-Server

- SvelteKit's CSRF (`checkOrigin`) blocks server-to-server POST requests from ecosystem apps. Set `csrf: { checkOrigin: false }` in `svelte.config.js` — origin validation is handled in `hooks.server.ts` instead.
- Platform delegation tokens use `sessionId: "platform:xxx"` which doesn't exist in the session table. The auth hooks must skip session lookup for these and just verify the user exists.
- Syr must accept `Authorization: Bearer` header (not just session cookie) for platform delegation tokens from ecosystem apps.

### Builder memory — the SPA build needs ~3.5 GB, and swap

GitHub Actions builds the images now, so this only matters if you build on the server.

The `@slyng/web` Vite build is the single heaviest thing in a deploy. Measured
peaks by heap cap: **4096 → 3.97 GB**, **3072 → 3.50 GB**, **2048 → fails**
with `JavaScript heap out of memory`. So ~3 GB is the floor for this bundle.

`--max-old-space-size` is an *allowance*, not a reservation — V8 grows toward
it and only collects hard near the limit, so a generous cap on a small builder
is actively harmful. `slyng.dockerfile` pins 3072 for that reason.

**The builder needs swap.** With none, a build that transiently exceeds free
memory is SIGKILLed by the kernel. SIGKILL writes nothing, so the symptom is
not an error — the deployment log stops mid-line and Dokploy records the
deployment as **Cancelled**, not failed. It looks like a queue or webhook
problem and is not one. This bit us on a 7.6 GB host with ~3.5 GB free and no
swap: every deploy after the memory ceiling was crossed came back "Cancelled",
including manual ones, with no error text anywhere.

```bash
free -h                              # Swap: 0B is the tell
sudo dmesg -T | grep -i 'killed process'   # confirms it

sudo fallocate -l 4G /swapfile && sudo chmod 600 /swapfile
sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

3072 narrows the margin; swap is what creates one. A host that also runs other
stacks should have both.

### Docker on Hetzner

- If an object-store container gets stuck where `docker kill` / `docker rm` hang, fix with `systemctl restart docker`, then `docker rm -f <id>`.
- Always clean up stuck containers before redeploying: `docker rm -f $(docker ps -a --filter "name=slyng" -q)`.
- Don't use `container_name` in compose — let Dokploy manage naming.

---

## Syr Instance Requirements

For Slyng to work with a Syr instance, the Syr instance needs:

1. `csrf: { checkOrigin: false }` in `svelte.config.js`
2. `Authorization: Bearer` support in `hooks.server.ts`
3. Platform delegation token handling (skip session lookup for `platform:` prefix)
4. `PLATFORM_DELEGATE_SECRET` env var set (32+ chars)
5. Bot Fight Mode disabled (or WAF skip rule for `/api/platform/`)
