---
title: Install Slyng
description: Set up your own Slyng site with Docker Compose, a reverse proxy, storage and calls, by hand or with Dokploy, and check that it works.
status: available
since: '1.0'
order: 0
---

This page takes you from an empty Linux server to a working site. You need to be comfortable with a terminal, DNS and Docker.

People on your site trust you with their conversations. You can read every message in server channels and every direct message that isn't encrypted, and losing your disk means losing their history. Read [Security](/hosting/security) before you invite anybody.

## What you need

- A Linux server with Docker and the Compose plugin, version 2.20 or newer. The images run on 64-bit Intel/AMD and ARM.
- A public IP address and a domain. HTTPS is required, because browsers don't allow calls or encryption without it.
- S3 storage for files. You can rent it, for example from Cloudflare R2, or run it yourself.

As an estimate, 2 processor cores, 4 GB of memory and 40 GB of disk are a reasonable start for a small community. We haven't measured this. Video calls use the most bandwidth, because everything people share goes through your server.

Three addresses are used in these pages. Replace them with your own, and point the DNS records of the first two at your server. The [storage page](/hosting/storage) covers the third.

| Address            | What it serves      |
| ------------------ | ------------------- |
| `chat.example.com` | The app and its API |
| `lk.example.com`   | LiveKit, for calls  |
| `s3.example.com`   | Files               |

## What runs

```mermaid
flowchart LR
  P["Browser or app"] -->|HTTPS| R["Reverse proxy"]
  R --> W["slyng: the web app, 5174"]
  R --> A["slyng-api: the API, 5175"]
  R -->|gRPC| B["slyng-api: bots, 5179"]
  R --> L["livekit, 7880"]
  P -->|"sound and video, UDP"| L
  A --> D["surrealdb"]
  K["slyng-worker: exports"] --> D
  A --> S["S3 storage"]
  K --> S
```

Port 5178 is for the worker, inside the Docker network. Never publish it.

## 1. Get the files

```bash
git clone --depth 1 --branch v1.4.1 https://github.com/syr-is/slyng
cd slyng
```

You need `docker-compose.prod.yml` and `docker/prod/livekit.yaml` from it. The images come from `ghcr.io/syr-is`, and nothing is built on your server.

## 2. Set up storage

Follow [Storage](/hosting/storage) first, because the next step needs its address and keys.

## 3. Write the settings

Create a file called `.env` next to the Compose file. The `.env.example` in the repository is for development, so don't copy it.

```ini file=.env
SLYNG_VERSION=1.4.1
COMPOSE_FILE=docker-compose.prod.yml:docker-compose.local.yml

PUBLIC_URL=https://chat.example.com
PUBLIC_HOSTNAME=chat.example.com
BOT_GRPC_HOST=chat.example.com

SURREALDB_PASS=
PLATFORM_DELEGATE_SECRET=
SLYNG_JWT_SECRET=
SLYNG_STATE_SECRET=
SLYNG_SESSION_SECRET=

LIVEKIT_NODE_IP=203.0.113.10
LIVEKIT_PUBLIC_URL=wss://lk.example.com
LIVEKIT_API_KEY=
LIVEKIT_API_SECRET=

S3_PROVIDER=r2
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_BUCKET=slyng
S3_REGION=auto
S3_ACCESS_KEY_ID=
S3_SECRET_ACCESS_KEY=
S3_PUBLIC_URL=https://s3.example.com
S3_CORS_ORIGINS=https://chat.example.com,tauri://localhost,http://tauri.localhost,https://tauri.localhost
```

Fill in each empty secret with its own output of this command:

```bash
openssl rand -hex 32
```

`LIVEKIT_NODE_IP` is your server's public address. Then keep the file to yourself with `chmod 600 .env`, and store a copy somewhere safe. All other settings are in the [settings table](/hosting/settings).

::: warning
Don't change `PLATFORM_DELEGATE_SECRET` later. It locks the keys that sign for your local accounts, and those keys can't be opened with another secret.
:::

## 4. Let your proxy reach the containers

The Compose file publishes only the ports of LiveKit. If your proxy runs on the same machine outside Docker, add this file, which opens the others to the machine itself. The `COMPOSE_FILE` line above already includes it. If you made this file for SeaweedFS in step 2, add these services to the ones in it. If you need neither, delete that line's `:docker-compose.local.yml`, because Compose stops when a file is missing.

```yaml file=docker-compose.local.yml
services:
  slyng:
    ports: ['127.0.0.1:5174:5174']
  slyng-api:
    ports: ['127.0.0.1:5175:5175', '127.0.0.1:5179:5179']
```

## 5. Set up the proxy

All of these go to `chat.example.com`, except the last. If you run SeaweedFS, add the route from the [storage page](/hosting/storage) too.

| Path                                           | Goes to                             |
| ---------------------------------------------- | ----------------------------------- |
| `/slyng.bot.v1.Bot`                            | 5179, over HTTP/2 without TLS (h2c) |
| `/api`, `/ws`                                  | 5175                                |
| `/.well-known/syr`, `/.well-known/did`         | 5175                                |
| `/oauth/`, `/.well-known/openid-configuration` | 5175                                |
| Everything else                                | 5174                                |
| `lk.example.com`, all paths                    | 7880                                |

[Dashboards](/specs/dashboards) need `/.well-known/did.json` to go to 5175 as well, where the site publishes its key. A route for everything that starts with `/.well-known/did` already has it.

`/oauth/` and `/.well-known/openid-configuration` are for [Sign in with Slyng](/bots/sign-in), which lets people sign in to other websites with their account on your site. They are new in 1.4.1. The page that people see there, `/sign-in`, belongs to the web app.

`/ws` and LiveKit use WebSockets. Send only those three `.well-known` paths to the API, because your certificates may need the others.

The simplest proxy is [Caddy](https://caddyserver.com), which gets certificates by itself.

```text file=Caddyfile
chat.example.com {
	handle /slyng.bot.v1.Bot/* {
		reverse_proxy h2c://127.0.0.1:5179
	}
	@api path /api /api/* /ws /ws/* /.well-known/syr /.well-known/syr/* /.well-known/did.json /.well-known/did/* /.well-known/openid-configuration /oauth/*
	handle @api {
		reverse_proxy 127.0.0.1:5175
	}
	handle {
		reverse_proxy 127.0.0.1:5174
	}
}

lk.example.com {
	reverse_proxy 127.0.0.1:7880
}
```

::: note
Slyng's own site runs on Dokploy with Traefik, behind Cloudflare. We haven't tested this Caddy file on a running site. If something in it is wrong, please [open an issue](https://github.com/syr-is/slyng/issues).
:::

## 6. Open the firewall and start

Open ports 80 and 443 for the proxy, and 7881/tcp and 50000-50100/udp for calls. Then start everything.

```bash
docker compose up -d
docker compose ps
```

If the API doesn't stay up, `docker compose logs slyng-api` usually names the setting that is missing.

## 7. Check it

- `https://chat.example.com` shows the sign-in page.
- `https://chat.example.com/.well-known/syr` returns JSON, not a web page.
- `https://chat.example.com/.well-known/openid-configuration` returns JSON too, and `issuer` in it is exactly your address.
- After signing in, you can upload a profile picture and see it. If not, look at [Storage](/hosting/storage).
- Two people on different networks can call each other. If not, look at [Calls](/hosting/calls).
- If you want bots, run the [check for gRPC](/hosting/bots).

## 8. Make yourself the administrator

1. Create your own local account on the site.
2. Put its username in `.env`, as in `SLYNG_ADMIN_USERNAMES=mina`. Upper and lower case count.
3. Run `docker compose up -d` again.

Keep this order. Whoever holds a listed username is an administrator, so a name that is listed before it is taken could be registered by somebody else.

You now have an **Instance** page in Settings, with the file size limit, the storage for each account, and the list of users. If the site is only for people you know, let them register and then [close sign-ups](/hosting/security).

## With Dokploy

[Dokploy](https://dokploy.com) manages Compose projects and Traefik for you, and Slyng's own site runs this way.

1. Create a **Compose** project from the Slyng repository, with `docker-compose.prod.yml` as its file.
2. Turn autodeploy off. New versions come from images, so a change in the repository gives you nothing to deploy.
3. Paste the settings of step 3 into the environment, without the `COMPOSE_FILE` line. Skip steps 4 and 5.
4. Add these domains, all with HTTPS.

| Service   | Host             | Path               | Port |
| --------- | ---------------- | ------------------ | ---- |
| slyng     | chat.example.com | `/`                | 5174 |
| slyng-api | chat.example.com | `/api`             | 5175 |
| slyng-api | chat.example.com | `/ws`              | 5175 |
| slyng-api | chat.example.com | `/.well-known/syr` | 5175 |
| slyng-api | chat.example.com | `/.well-known/did` | 5175 |
| livekit   | lk.example.com   | `/`                | 7880 |

Write the path as `/api`, not `/api/*`. The routes for bots and for Sign in with Slyng are already in the Compose file as Traefik labels. They use `BOT_GRPC_HOST`, so don't add domains for them.

Other panels that run Compose files behind Traefik should work the same way, if their HTTPS entry point is called `websecure`. We haven't tested any.

## Behind Cloudflare

- Set the encryption mode to **Full (strict)**.
- Turn **Bot Fight Mode** off. It blocks other sites that talk to yours.
- Turn on **gRPC** under Network if you want bots.
- Set the record for `lk.example.com` to **DNS only**. Cloudflare's proxy doesn't pass on the UDP that calls need.
