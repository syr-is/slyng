---
title: Running a bot
description: Keep a bot running on your computer at home or on a server, with systemd or Docker, and know what happens when it loses its connection.
status: available
since: '1.3'
order: 8
---

A bot works for as long as its program runs. You can start it by hand while you write it. For every day, let something start it again after a crash or a restart of the computer.

## At home

A computer at home is enough, and you don't have to open any ports on your router. The bot makes every connection itself:

```mermaid
flowchart LR
    B[Your bot] -->|port 443| S[Slyng site]
    B -->|files it sends| F[File storage]
    B -->|sound and video| C[Call server]
    B -->|what it plays| W[Web addresses]
```

The last two are only for bots that join calls. For calls, your network has to allow outgoing connections to the ports of the call server, usually over UDP. Home networks normally do. Some company networks don't.

The computer has to stay awake. While it sleeps, the bot is offline, and people who use its commands are told so.

## On Linux with systemd

This runs the bot under its own user and starts it again when it ends. Put the bot in `/opt/my-bot`, where every user can read it, and its settings in a file that only root can read:

```ini file=/etc/my-bot.env
SLYNG_URL=https://chat.example.com
SLYNG_TOKEN=paste-the-token-here
```

```ini file=/etc/systemd/system/my-bot.service
[Unit]
Description=My Slyng bot
Wants=network-online.target
After=network-online.target

[Service]
DynamicUser=yes
WorkingDirectory=/opt/my-bot
EnvironmentFile=/etc/my-bot.env
ExecStart=/usr/bin/node index.ts
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
```

```bash
sudo chmod 600 /etc/my-bot.env
sudo systemctl daemon-reload
sudo systemctl enable --now my-bot
journalctl -u my-bot -f
```

The last command shows what the bot prints. If Node is somewhere else on your computer, `which node` tells you where.

## With Docker

```dockerfile file=Dockerfile
FROM node:22-slim
# Only for bots that play sound or video.
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev
COPY . .
USER node
CMD ["node", "index.ts"]
```

```text file=.dockerignore
node_modules
.env
```

```yaml file=compose.yaml
services:
  bot:
    build: .
    env_file: .env
    init: true
    restart: unless-stopped
```

```bash
docker compose up -d --build
docker compose logs -f
```

The `.env` file stays outside the image, so you can share the image without giving away the token. There is no `ports` entry because nothing connects to the bot.

## Stopping politely

If the program is cut off, the site can take up to 90 seconds to notice that the bot is gone. It is nicer to say goodbye:

```typescript
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
	process.once(signal, () => {
		client.destroy();
		// A moment for the last words to get out.
		setTimeout(() => process.exit(0), 500);
	});
}

client.on('error', console.error);
await client.login(process.env.SLYNG_TOKEN!);
```

This also makes the bot leave a call it is in.

## When the connection breaks

The client connects again by itself. It waits about a second at first and up to a minute later on, and it never gives up once it has been connected.

If it is back within two minutes, it gets the events it missed. After longer breaks, or when more than 2,000 events were waiting, some are lost. You can find out:

```typescript
import { Client } from '@slyng/bot';

const client = new Client({ url: process.env.SLYNG_URL! });

client.on('reconnecting', ({ attempt, delayMs }) => {
	console.log(`Lost the connection. Attempt ${attempt} in ${delayMs} ms`);
});
client.on('resumed', ({ missed }) => {
	console.log(missed ? 'Back, but some events were lost' : 'Back, with everything');
});
client.on('error', console.error);

await client.login(process.env.SLYNG_TOKEN!);
```

The first `login()` is different. It fails after five attempts, or at once if the token is wrong, and then the program ends. With systemd or Docker as above, it starts again.

A revoked token ends the connection for good. You get an `error` with the code `bad_token`.

## One copy at a time

Every running copy of a bot gets every event, so two copies answer everything twice. Stop the bot on your laptop before you start it on the server. For trying out changes, a second bot account is easier.

## Storing data

The library stores nothing on disk. If your bot has to remember something, use a file or a database next to it. Keep only what you need, and tell people about it.
