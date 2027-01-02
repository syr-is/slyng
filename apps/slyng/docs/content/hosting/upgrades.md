---
title: Upgrades and backups
description: Pin a Slyng version, upgrade and go back safely, back up the database and files, and restore them on the same or another server.
status: available
since: '1.0'
order: 5
---

## Choose a version

Set `SLYNG_VERSION` to a full version, such as `1.4.2`, and you decide when your site changes. `1.4` follows the fixes of that version, and `latest` follows every release. The Compose file pulls images each time it starts the containers, so with `latest` a plain `docker compose up -d` can upgrade your site.

## Upgrade

1. Read the notes of the new version on the [releases page](https://github.com/syr-is/slyng/releases).
2. Make a backup, as below.
3. Get the Compose file of the new version. Versions can add services or settings, as 1.2 did with `slyng-worker` and 1.3 did with the route for bots. If you set up your proxy by hand, 1.4 needs [two more paths](/hosting#5-set-up-the-proxy) for Sign in with Slyng.
4. Set `SLYNG_VERSION` and start.

```bash
git fetch --depth 1 origin tag v1.4.2
git checkout v1.4.2
docker compose up -d
docker compose logs -f slyng-api
```

In Dokploy, change `SLYNG_VERSION` and press **Deploy**. The site is away for a moment while the API restarts. Exports that were running start again by themselves.

::: warning
With 1.4, apps and bots from before it can't join calls or write encrypted messages until they update. In a browser, reloading is enough. Permissions such as Speak and Attach Files now count, so look through your roles.
:::

1.4.1 adds two addresses, `/oauth/` and `/.well-known/openid-configuration`. With Traefik or Dokploy, the Compose file routes them by itself. If you wrote the rules of your proxy yourself, [add them](/hosting#5-set-up-the-proxy).

Accounts only move to [new IDs](/roadmap/post-quantum-migration) when you turn that on. Make another backup right before. Once an account has moved, going back to 1.3 means restoring it.

## Go back

Set the old version, use the Compose file of that version, and start again. A new version may already have changed the database in a way the old one doesn't expect, so the safe way back is to restore the backup from before the upgrade.

## What to back up

| What             | Why                                                                                             |
| ---------------- | ----------------------------------------------------------------------------------------------- |
| The database     | Accounts, servers, messages and settings.                                                       |
| The bucket       | Every uploaded file. The database only has their addresses.                                     |
| Your `.env` file | Without `PLATFORM_DELEGATE_SECRET`, a restored site can't use the signing keys of its accounts. |

Keep copies on another machine, and encrypt them. A copy of the database holds everybody's unencrypted messages. Keep the `.env` file apart from it.

## Back up the database

The database is SurrealDB 2.6, and its own program can export it while the site runs. Run this in the folder of your Compose file.

```bash
set -a; . ./.env; set +a

docker compose exec -T \
  -e SURREAL_USER=root -e SURREAL_PASS="$SURREALDB_PASS" \
  surrealdb /surreal export --log none --endpoint http://localhost:8000 \
  --namespace slyng --database slyng - > "slyng-$(date +%F).surql"
```

`--log none` matters. Without it, SurrealDB writes a line of its log into the backup, and restoring stops there. These pages left it out before Slyng 1.4. If you have a backup from then, look at its end and delete a last line with a date and `surreal::cli::export` in it.

Look at the file afterwards. It should start with SurrealQL text and have a size that makes sense. If you changed `SURREALDB_NAMESPACE` or `SURREALDB_DATABASE`, use your names.

For the files, use the tools of your storage service, or a program such as [rclone](https://rclone.org) that copies S3 buckets. If you run SeaweedFS, you can also stop it and copy its volume.

## Restore the database

Restore into a new, empty database next to the old one. If something goes wrong, the old one is still there.

1. Stop the services that use the database.

   ```bash
   docker compose stop slyng-api slyng-worker
   ```

2. Copy the backup into the container and import it under a new name.

   ```bash
   set -a; . ./.env; set +a
   docker compose cp slyng-2027-01-15.surql surrealdb:/tmp/restore.surql

   docker compose exec -T \
     -e SURREAL_USER=root -e SURREAL_PASS="$SURREALDB_PASS" \
     surrealdb /surreal import --log none --endpoint http://localhost:8000 \
     --namespace slyng --database slyng_restored /tmp/restore.surql
   ```

3. Set `SURREALDB_DATABASE=slyng_restored` in `.env` and start again with `docker compose up -d`.

On a new server, [install Slyng](/hosting) with your old `.env`, but start only `surrealdb` before the import.

::: warning
We restored a small site with these commands and got an identical copy, but haven't timed or tested them with a large one. Practise a restore on another machine before you need one.
:::

## The database's own version

The Compose file names the SurrealDB version that Slyng was built for. Don't change it on your own. A newer database can change its files so that the older one can't read them any more.
