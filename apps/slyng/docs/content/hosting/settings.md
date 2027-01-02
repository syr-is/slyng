---
title: Settings
description: Every environment variable in the production Compose file, with its default, what it does, and whether it must stay secret.
status: available
since: '1.0'
order: 1
---

These variables go into the `.env` file next to `docker-compose.prod.yml`, or into the environment of your panel. After a change, run `docker compose up -d`.

Many defaults point at Slyng's own site. The ones marked **set this** have to be your own, even though Compose may start without them.

## Version and services

| Variable           | Default  | Meaning                                                                                                           | Secret |
| ------------------ | -------- | ----------------------------------------------------------------------------------------------------------------- | ------ |
| `SLYNG_VERSION`    | `latest` | Which release to run, such as `1.4.3`. See [Upgrades](/hosting/upgrades).                                         | No     |
| `COMPOSE_PROFILES` | empty    | Turns on optional services. `landing` starts Slyng's public website and these docs, which your site doesn't need. | No     |

## Addresses

| Variable                             | Default                | Meaning                                                                                                                                 | Secret |
| ------------------------------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `PUBLIC_URL`                         | `https://app.slyng.gg` | **Set this.** The address of your site. Identities and links are made with it.                                                          | No     |
| `PUBLIC_HOSTNAME`                    | `app.slyng.gg`         | **Set this.** The same host without `https://`. Twitch players need it.                                                                 | No     |
| `SLYNG_API_PORT`                     | `5175`                 | The port of the API. Leave it, unless you also change your proxy.                                                                       | No     |
| `SLYNG_ALLOWED_ORIGINS`              | empty                  | Other web addresses that may use the API with a person's session, separated by commas. The site itself and the apps are always allowed. | No     |
| `CORS_REFLECT_ANY_ORIGIN_PUBLIC_API` | off                    | `true` lets web pages anywhere read the public identity data. Other sites don't need it to talk to yours.                               | No     |
| `BOT_GRPC_HOST`                      | `app.slyng.gg`         | **Set this** with Traefik. The host in the routes for bots and sign-in.                                                                 | No     |
| `BOT_GRPC_ROUTER`                    | `slyng-bots`           | The name of that route. Change it if two Slyng sites share one Traefik.                                                                 | No     |
| `BOT_MAX_CALLS`                      | `25`                   | How many calls one bot can be in at once. Each call with a picture sends about 2.6 Mbit/s through your server.                          | No     |

## Secrets and accounts

| Variable                           | Default           | Meaning                                                                                                                  | Secret |
| ---------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------------------ | ------ |
| `PLATFORM_DELEGATE_SECRET`         | none, required    | Locks the signing keys the site holds for local accounts. At least 32 characters. Changing it makes those keys unusable. | Yes    |
| `SLYNG_JWT_SECRET`                 | none, required    | Signs access tokens. At least 32 characters.                                                                             | Yes    |
| `SLYNG_STATE_SECRET`               | random each start | Protects sign-ins that are under way. Without it, a restart interrupts them.                                             | Yes    |
| `SLYNG_SESSION_SECRET`             | empty             | Used when `SLYNG_STATE_SECRET` isn't set.                                                                                | Yes    |
| `SLYNG_REGISTRATION_MODE`          | `open`            | `open` or `closed`. `invite_only` exists too, but 1.3 has no screen to make its codes.                                   | No     |
| `SLYNG_ADMIN_USERNAMES`            | empty             | Usernames of local accounts that administer the site, separated by commas. Upper and lower case count.                   | No     |
| `SLYNG_SANDBOXES_PER_BOT`          | `10`              | How many [sandboxes](/bots/sandboxes) each bot can have. `0` turns new ones off.                                         | No     |
| `PLATFORM_TOKEN_EXPIRES_IN`        | `86400`           | How long the access of another site lasts, in seconds.                                                                   | No     |
| `PLATFORM_REGISTRATION_EXPIRES_IN` | `600`             | How long somebody has to approve another site, in seconds.                                                               | No     |
| `INDEPENDENT_LOGIN_CALLBACK_TTL`   | `300`             | How long the browser has to finish a sign-in that was approved on a device, in seconds.                                  | No     |

## Database

| Variable              | Default | Meaning                                                                                                                                                                             | Secret |
| --------------------- | ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `SURREALDB_PASS`      | none    | **Set this** before the first start. The database keeps the password it started with, so changing it here later locks Slyng out. The worker's access to the API is derived from it. | Yes    |
| `SURREALDB_USER`      | `root`  | Leave it. The database in the Compose file always starts with the user `root`.                                                                                                      | No     |
| `SURREALDB_NAMESPACE` | `slyng` | The namespace in SurrealDB.                                                                                                                                                         | No     |
| `SURREALDB_DATABASE`  | `slyng` | The database in that namespace.                                                                                                                                                     | No     |

## Storage

[Storage](/hosting/storage) shows complete examples.

| Variable               | Default                       | Meaning                                                                                        | Secret |
| ---------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------- | ------ |
| `S3_PROVIDER`          | `r2`                          | `r2` or `seaweedfs`. The code also accepts `minio`.                                            | No     |
| `S3_ENDPOINT`          | none, required                | Where the API and the worker reach the storage.                                                | No     |
| `S3_BUCKET`            | `slyng`                       | The bucket.                                                                                    | No     |
| `S3_REGION`            | `auto`                        | The region. `auto` is right for R2.                                                            | No     |
| `S3_ACCESS_KEY_ID`     | none, required                | The access key.                                                                                | Yes    |
| `S3_SECRET_ACCESS_KEY` | none, required                | The secret key.                                                                                | Yes    |
| `S3_PUBLIC_URL`        | `https://s3.slyng.gg`         | **Set this.** The address people's browsers load files from.                                   | No     |
| `S3_CORS_ORIGINS`      | Slyng's own site and the apps | **Set this** with SeaweedFS. Web addresses that may upload. For R2 you set this in Cloudflare. | No     |

## Calls

| Variable             | Default             | Meaning                                                                    | Secret |
| -------------------- | ------------------- | -------------------------------------------------------------------------- | ------ |
| `LIVEKIT_NODE_IP`    | none                | **Set this.** The public IP address of your server.                        | No     |
| `LIVEKIT_PUBLIC_URL` | `wss://lk.slyng.gg` | **Set this.** The address of LiveKit for browsers, starting with `wss://`. | No     |
| `LIVEKIT_API_KEY`    | none                | **Set this.** The name of the key that Slyng and LiveKit share.            | Yes    |
| `LIVEKIT_API_SECRET` | none                | **Set this.** The secret that belongs to it.                               | Yes    |

## Files and other websites

| Variable                  | Default              | Meaning                                                                                                                                                        | Secret |
| ------------------------- | -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `UPLOAD_MAX_BYTES`        | `524288000` (500 MB) | The highest size any file in chat can have.                                                                                                                    | No     |
| `ACCOUNT_FILE_MAX_BYTES`  | `2147483648` (2 GB)  | The biggest [account file](/using/exports) people can import.                                                                                                  | No     |
| `PROXY_MAX_BYTES`         | `104857600` (100 MB) | The biggest file the site fetches from elsewhere to show it.                                                                                                   | No     |
| `PROXY_TIMEOUT_MS`        | `10000`              | How long the site waits for another website, in milliseconds.                                                                                                  | No     |
| `PROXY_ALLOW_PRIVATE_IPS` | off                  | `true` lets the site fetch from private network addresses, and send notifications to them, such as to an ntfy server at home. Leave it off on a public server. | No     |

The normal limit for one file (100 MB) and the storage for each account (5 GB) are in the app, in **Settings** under **Instance**. The API can also read them from `SLYNG_MAX_FILE_SIZE_MB` and `SLYNG_STORAGE_LIMIT_GB`, but the production Compose file doesn't pass those two on.

## GIF search

GIF search is off until you add a key from [Klipy](https://klipy.com).

| Variable              | Default                        | Meaning                                                                 | Secret |
| --------------------- | ------------------------------ | ----------------------------------------------------------------------- | ------ |
| `KLIPY_WEB`           | empty                          | Your key. It turns the search on.                                       | Yes    |
| `KLIPY_CUSTOMER_SALT` | a public value                 | Set a random value with the key, so Klipy can't work out who a user is. | Yes    |
| `KLIPY_API_BASE`      | `https://api.klipy.com/api/v1` | The address of the service.                                             | No     |
| `KLIPY_MEDIA_HOSTS`   | `static.klipy.com`             | Hosts the GIFs may come from.                                           | No     |

## Worker

The worker prepares account exports and imports.

| Variable          | Default | Meaning                                                   | Secret |
| ----------------- | ------- | --------------------------------------------------------- | ------ |
| `WORKER_JOBS`     | `2`     | How many exports and imports each worker handles at once. | No     |
| `WORKER_REPLICAS` | `1`     | How many workers run.                                     | No     |
| `WORKER_CPUS`     | `1`     | The most processor cores each worker may use.             | No     |
| `WORKER_MEMORY`   | `512M`  | The most memory each worker may use.                      | No     |

If people wait long for exports, raise `WORKER_JOBS` first, together with the processor and memory limits. Files are put together on disk, so leave room for the biggest file times the number of jobs.

## Fixed values

The Compose file sets `NODE_ENV`, `SURREALDB_URL`, `LIVEKIT_URL`, `WORKER_GRPC_PORT`, `BOT_GRPC_PORT` and `API_GRPC_URL` itself. They connect the containers with each other, and you don't have to change them.
