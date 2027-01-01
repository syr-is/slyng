---
title: Bots on your site
description: Let bots connect to your site over gRPC through Traefik, Caddy, nginx or Cloudflare, and check the route with one command.
status: available
since: '1.3'
order: 4
---

People can [make bots](/bots) on your site without any setup, but the programs behind them need a way in. Bots connect over gRPC on the same address and port as the app, `chat.example.com:443`. Your proxy has to send the path `/slyng.bot.v1.Bot` to port 5179 of `slyng-api`, using HTTP/2 without TLS, also called h2c.

The rest of Slyng works without this route.

Each bot can have up to 10 [sandboxes](/bots/sandboxes), which are accounts for trying things out. They only work for the people who make and test the bot. Set [`SLYNG_SANDBOXES_PER_BOT`](/hosting/settings) to allow more or fewer.

## Check it

This works for every setup.

```bash
printf '\0\0\0\0\0' | curl -sS --http2 -D - -o /dev/null --data-binary @- \
  -H 'content-type: application/grpc' -H 'te: trailers' \
  https://chat.example.com/slyng.bot.v1.Bot/GetMe
```

The answer should contain `grpc-status: 16`. It means that the API answered and refused you because you sent no token. A web page, a 404 or a 502 means that the request went somewhere else.

## Traefik and Dokploy

The Compose file already has the route, as labels on `slyng-api`. This is the setup Slyng's own site uses.

- Set `BOT_GRPC_HOST` to your host, such as `chat.example.com`.
- Set `BOT_GRPC_ROUTER` to another name if two Slyng sites share one Traefik.
- `slyng-api` has to be on the same Docker network as Traefik. In Dokploy it is, once it has a domain.
- The labels expect an entry point called `websecure`, and use the certificate that Traefik already has for the host.

Don't add this route as a domain in Dokploy. Its domains can't use h2c.

## Caddy

Not tested by us. It needs port 5179 on the machine, as in the [installation](/hosting).

```text file=Caddyfile
chat.example.com {
	handle /slyng.bot.v1.Bot/* {
		reverse_proxy h2c://127.0.0.1:5179
	}
	# the rest of your site
}
```

## nginx

Not tested by us. The server block needs HTTP/2, and bots keep one connection open for a long time, so the time limits have to be long.

```text file=nginx.conf
server {
	listen 443 ssl;
	http2 on;
	server_name chat.example.com;

	location /slyng.bot.v1.Bot/ {
		grpc_pass grpc://127.0.0.1:5179;
		grpc_read_timeout 1h;
		grpc_send_timeout 1h;
		client_max_body_size 0;
	}

	# the rest of your site
}
```

`http2 on;` needs nginx 1.25.1 or later. Older versions use `listen 443 ssl http2;`.

## Cloudflare

Turn on **gRPC** under Network for your domain, in addition to the route in your own proxy. Without it, Cloudflare answers bots with an error while the app keeps working. Bot Fight Mode has to be off as well.

## Bots that play sound and video

These also join calls, so they need the same [LiveKit ports](/hosting/calls) as people do. A bot runs on its owner's computer, so its work doesn't load your server. The video it sends does use your bandwidth, once for each person who watches.
