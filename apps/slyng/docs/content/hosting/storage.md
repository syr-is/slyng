---
title: Storage
description: Keep uploads in Cloudflare R2 or in your own SeaweedFS, with the right public access, CORS rules and settings, and test the result.
status: available
since: '1.0'
order: 2
---

Slyng keeps files in S3 storage. Browsers upload straight to it, so it needs an address that people can reach and rules that let your site use it.

Two kinds of files share the bucket. Paths with `/public/` in them, such as profile pictures and files in chat, can be read by anyone who has the link. Everything else is private, for example private library files and the account exports under `transfers/`. Setting up storage is mostly about keeping these two apart.

## Cloudflare R2

This is what Slyng's own site uses.

1. Create a bucket and connect a domain to it, such as `s3.example.com`. Keep the `r2.dev` address off.
2. Before anything is uploaded, add a custom rule under Security for the domain, with the action **Block**:

   ```text
   (http.host eq "s3.example.com" and not http.request.uri.path contains "/public/")
   ```

3. Add this CORS policy to the bucket, with your own address first. The other three belong to the desktop and phone apps.

   ```json
   [
   	{
   		"AllowedOrigins": [
   			"https://chat.example.com",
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

4. Create an API token with **Object Read & Write** for this bucket only.
5. Put the values in your settings.

```ini file=.env
S3_PROVIDER=r2
S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com
S3_BUCKET=slyng
S3_REGION=auto
S3_ACCESS_KEY_ID=<from the token>
S3_SECRET_ACCESS_KEY=<from the token>
S3_PUBLIC_URL=https://s3.example.com
```

::: warning
Without the rule from step 2, a connected domain makes the whole bucket readable, including private files and account exports.
:::

## Your own SeaweedFS

[SeaweedFS](https://github.com/seaweedfs/seaweedfs) is open source storage that you run next to Slyng. Slyng's automated tests use it. The production Compose file doesn't include it, so you add it yourself. We haven't run the setup below on a public site, so test it before you rely on it.

First, say who may read what. Replace the two keys with your own, made with `openssl rand -hex 16` and `openssl rand -hex 32`.

```json file=s3.json
{
	"identities": [
		{
			"name": "anonymous",
			"actions": ["Read:slyng/uploads/*/public/*", "Read:slyng/servers/*/public/*"]
		},
		{
			"name": "slyng",
			"credentials": [{ "accessKey": "<access key>", "secretKey": "<secret key>" }],
			"actions": ["Admin", "Read", "Write", "List", "Tagging"]
		}
	]
}
```

Then add the service to `docker-compose.local.yml`, the second Compose file of the [installation](/hosting). If you don't have that file yet, create it.

```yaml file=docker-compose.local.yml
services:
  seaweedfs:
    image: chrislusf/seaweedfs:4.57
    command: server -dir=/data -s3 -s3.port=8333 -s3.config=/etc/seaweedfs/s3.json
    volumes:
      - seaweedfs-data:/data
      - ./s3.json:/etc/seaweedfs/s3.json:ro
    ports: ['127.0.0.1:8333:8333']
    restart: unless-stopped

volumes:
  seaweedfs-data:
```

Send `s3.example.com` to port 8333 in your proxy, and only that port. The proxy has to keep the `Host` header, because upload links are signed for that name. Caddy keeps it by default. With nginx, add `proxy_set_header Host $host;` and `client_max_body_size 0;`.

```text file=Caddyfile
s3.example.com {
	reverse_proxy 127.0.0.1:8333
}
```

The public address contains the name of the bucket this time.

```ini file=.env
S3_PROVIDER=seaweedfs
S3_ENDPOINT=http://seaweedfs:8333
S3_BUCKET=slyng
S3_REGION=us-east-1
S3_ACCESS_KEY_ID=<access key>
S3_SECRET_ACCESS_KEY=<secret key>
S3_PUBLIC_URL=https://s3.example.com/slyng
S3_CORS_ORIGINS=https://chat.example.com,tauri://localhost,http://tauri.localhost,https://tauri.localhost
```

When the API starts, it creates the bucket and sets its CORS rules. If SeaweedFS wasn't ready yet, `docker compose logs slyng-api` shows "Failed to initialize object store". Restart the API then.

## Other S3 services

With `S3_PROVIDER=r2`, Slyng signs uploads for `S3_ENDPOINT`, serves files from `S3_PUBLIC_URL`, and changes nothing in the bucket. Other services may work this way if they accept addresses with the bucket in the path. You have to set the public access and CORS yourself. We have only used R2 like this.

## Test it

1. Upload a profile picture and look at it in a private window.
2. Upload a private file under **Files**, and make sure it opens for you.
3. Ask for a private path without signing in. The answer has to be 403. A 404 means that the path isn't blocked. With SeaweedFS, add the bucket's name before `/transfers`.

```bash
curl -sI https://s3.example.com/transfers/test.zip | head -1
```

If uploads fail and the browser's console mentions CORS, the address of your site is missing from the CORS rules.

## Moving to other storage

Slyng keeps the full address of each file in its database. If you change `S3_PUBLIC_URL`, old files still point to the old address, so choose a name you can keep and move the storage behind it.
