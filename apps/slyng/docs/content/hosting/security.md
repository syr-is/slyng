---
title: Security
description: A checklist for people who host Slyng, covering sign-ups, administrators, secrets, firewalls, updates and what your members trust you with.
status: available
since: '1.0'
order: 6
---

## What people trust you with

As the host you can read the database and the bucket. That includes messages in server channels, groups, direct messages without encryption, deleted messages that haven't been erased, private library files, and who talks to whom. You can't read [encrypted direct messages](/using/encrypted-messages) or listen to calls. Because you serve the web app, people also trust you not to change it.

Tell your members who runs the site, who else has access to the server, and how long you keep backups. Depending on where you live, laws on personal data may apply to you.

## Checklist

### Sign-ups

- Decide who may register. `SLYNG_REGISTRATION_MODE` starts as `open`, which lets anybody make an account.
- For a private site, let your people register first, then set it to `closed`.
- `closed` stops new local accounts only. People with an account on another site can still sign in, and they still need an invite to get into a server.
- The `invite_only` mode asks for a code, but version 1.3 has no screen to create codes. Use `open` or `closed`.

### Administrators

- Register the account first, and add its name to `SLYNG_ADMIN_USERNAMES` afterwards. Whoever holds a listed name is an administrator.
- Take a name off the list when that person stops helping.
- Turn on a second step for signing in for each administrator, in **Settings** under **Security**.

An administrator of the site can change its limits, see its users and look through the files in their libraries. Being one gives no rights inside other people's servers.

### Secrets

- Make every secret with `openssl rand -hex 32`, and use a different one for each setting.
- Run `chmod 600 .env`, and never commit the file.
- Keep a copy of `PLATFORM_DELEGATE_SECRET`. If you lose it or change it, the signing keys of local accounts stop working.
- If `SLYNG_JWT_SECRET` gets out, replace it. Tokens signed with the old one stop working.

### Network

- Open only what is needed: 80 and 443 for the proxy, 7881/tcp and 50000-50100/udp for calls, and SSH for yourself.
- Never publish port 8000 (database) or 5178 (worker). Neither is encrypted.
- Docker opens published ports past firewalls such as `ufw`. In your own Compose files, write `127.0.0.1:` before a port that only the proxy needs.
- Leave `PROXY_ALLOW_PRIVATE_IPS` off.
- Slyng fetches pictures and link previews from addresses that people post, and asks the home server that somebody enters when signing in. It refuses private addresses and names without a dot, but it doesn't check where other names lead. Don't put services without a password on the same Docker network or where the server can reach them.

### Storage

- Make sure that only paths with `/public/` can be read by everybody. The [test on the storage page](/hosting/storage) takes a minute.
- Give Slyng a key for its own bucket and nothing else.

### Updates

- Watch the [releases](https://github.com/syr-is/slyng/releases) on GitHub, and install fixes soon. Version 1.2 fixed a security problem in signing in, so don't run anything older.
- Update the server's own system, Docker and your proxy too.
- [Make backups](/hosting/upgrades), keep them on another machine, and practise restoring them.

## Handling abuse

Reports in a server go to the moderators of that server. They don't reach you, so give people another way to contact you, for example an address in your server's description.

## Report a security problem in Slyng

Please don't describe it in a public issue before there is a fix. If the [repository](https://github.com/syr-is/slyng) shows **Report a vulnerability** under its Security tab, use that.
