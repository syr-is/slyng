---
title: Calls
description: Set up LiveKit for voice and video, open the right ports, understand what works without TURN, and find out why a call fails.
status: available
since: '1.0'
order: 3
---

Calls go through [LiveKit](https://livekit.io), which the Compose file starts for you. Each person sends their sound and video to LiveKit once, and LiveKit passes it on to the others. It can't open what it passes on, because [calls are encrypted](/using/calls) between the people in them.

## Settings

```ini file=.env
LIVEKIT_NODE_IP=203.0.113.10
LIVEKIT_PUBLIC_URL=wss://lk.example.com
LIVEKIT_API_KEY=<a random name>
LIVEKIT_API_SECRET=<at least 32 random characters>
```

`LIVEKIT_NODE_IP` has to be the public address of the server. LiveKit tells browsers to send sound and video there, so a private address gives you calls that connect and stay silent.

## Ports

| Port            | For                                 | Reached through                       |
| --------------- | ----------------------------------- | ------------------------------------- |
| 7880/tcp        | Setting up the call (WebSocket)     | Your proxy, as `wss://lk.example.com` |
| 7881/tcp        | Sound and video when UDP is blocked | Directly                              |
| 50000-50100/udp | Sound and video                     | Directly                              |

These come on top of 80 and 443 for your proxy. Open 7881 and the UDP range in the firewall of your server, and in that of your hosting company if it has one. The Compose file also publishes 7880 on all addresses. When the proxy runs on the same machine, you can close it in the firewall of your hosting company. One like `ufw` on the server itself doesn't stop ports that Docker publishes.

The UDP range is in `docker/prod/livekit.yaml` and in the Compose file. If you change it, change both. Keep it small, because Docker slows down when it publishes thousands of ports.

Don't put LiveKit behind Cloudflare's proxy. Set its DNS record to **DNS only**.

## TURN

TURN is a relay for people whose network only allows ordinary HTTPS. LiveKit has one built in, but the configuration that comes with Slyng doesn't turn it on. LiveKit tries UDP first and TCP on port 7881 next. People on a network that blocks both can't join calls.

If your community needs TURN, [LiveKit's documentation](https://docs.livekit.io/home/self-hosting/deployment/) explains the `turn` section for `livekit.yaml`. It needs its own domain and certificate. We haven't tested it with Slyng.

## Versions

The Compose file uses LiveKit's `latest` image. To decide yourself when it changes, name a version in your own Compose file.

```yaml file=docker-compose.local.yml
services:
  livekit:
    image: livekit/livekit-server:v1.14.1
```

Slyng's automated tests use the newest one as well.

## When a call doesn't work

- **"Join voice" fails right away.** Open `https://lk.example.com` in a browser. If you don't get an answer from LiveKit, check the DNS record, the certificate and the route in your proxy.
- **People join and hear nothing.** Check `LIVEKIT_NODE_IP` and the UDP ports. Test with a phone on mobile data, because two people in one network can hide the problem.
- **It fails for one person only.** Their network probably blocks UDP and port 7881.
- **The browser asks for no microphone.** The site isn't on HTTPS.

`docker compose logs livekit` shows who joined and why connections ended.
