---
title: HTTP API
description: The address, sign-in, errors, limits, lists and uploads of the HTTP API that the Slyng apps use, and where to find every request.
status: available
since: '1.0'
order: 4
---

The Slyng apps talk to the server over this API. You can use it for scripts and for apps of your own. For a bot, the [bot API](/reference/bot-api) is the better choice, because it also brings events and was made for others to use.

Every request, with its fields, is in [/openapi.json](/openapi.json). You can open that file in any program that reads OpenAPI. This page explains what they have in common.

## Address

Everything is under `/api` on the site, for example `https://chat.example.com/api/servers/@me`. Three addresses are at the root instead, so that other sites can find them:

- `/.well-known/syr`
- `/.well-known/syr/{did}`
- `/.well-known/did/{did}`

Bodies are JSON in both directions, up to 2 MB.

## Signing in

| Who         | What to send                                                    |
| ----------- | --------------------------------------------------------------- |
| The web app | The cookie `slyng_session`, which the server sets at sign-in    |
| Other apps  | `Authorization: Bearer <session>`                               |
| Bots        | `Authorization: Bot <token>`, with the token from `/developers` |

This lists the servers a bot is in:

```bash
curl https://chat.example.com/api/servers/@me \
  -H "authorization: Bot $SLYNG_TOKEN"
```

A bot can use the requests about servers it is in, within its permissions, and a few others that it needs. Requests about a person's own account are refused with `403`.

A web page on another site can't use someone's session. The host can allow more origins with `SLYNG_ALLOWED_ORIGINS`, as described in [settings](/hosting/settings).

## Errors

An error has a status and a JSON body. `message` says what went wrong in words you can show to people.

```json
{
	"message": "Slow mode is on. Try again in 12s.",
	"retry_after": 12
}
```

| Status | Reason                                                                                                        |
| ------ | ------------------------------------------------------------------------------------------------------------- |
| `400`  | Something in the request isn't right. `errors` often lists the fields, with a `path` and a `message` for each |
| `403`  | You aren't allowed to, or you aren't signed in                                                                |
| `404`  | It doesn't exist, or you can't see it                                                                         |
| `409`  | It exists already, or it is in a state that doesn't allow this                                                |
| `429`  | Too many requests                                                                                             |
| `5xx`  | Something went wrong on the server                                                                            |

::: planned 1.4
A `403` over a permission has it in `missing`, such as `"missing": "ATTACH_FILES"`. It is `READ_MESSAGES` when you can't see the channel, whatever else you lack there. The answer to sending a message has `missing` too, when it mentions everyone and nobody was notified.
:::

A missing, wrong or expired session gives `403` in most places, where many other APIs use `401`. If you get `403` for everything, sign in again.

## Limits

Most requests have no limit of their own. These do:

- Signing in, creating an account, changing a password, and moving an account allow between 5 and 120 requests a minute from one address, depending on the request. In 1.3 the API counts the address of your reverse proxy, so everybody on a site shares these limits.
- A [webhook](/bots/webhooks) takes 30 messages a minute.
- Slow mode limits how often someone can write in a channel.
- Using commands and buttons is limited to 2 a second, and up to 10 at once.

A `429` says how many seconds to wait, in the `Retry-After` header for the first two and in `retry_after` in the body for the others.

## IDs, times and permissions

- An ID has its kind in front, such as `channel:8f2k1x` or `message:9a0b3c`. Treat it as one text, and encode it when you put it in an address.
- People and bots are identified by their [DID](/identity/dids).
- Times are texts in ISO 8601, such as `2026-01-31T18:00:00.000Z`.
- Permissions are a number with one bit for each permission, sent as a text because it can get too large for a JavaScript number. The [list of bits](/reference/bot-library#permissions) is on the page about the bot library.

## Long lists

Many lists take `limit`, `offset` and `q` for searching. They give 50 entries unless you ask for another number, and 200 at most. The answer has the entries and how many there are altogether:

```json
{ "items": [], "total": 0 }
```

## Uploads

Files go directly to the file storage, in three steps:

1. `POST /api/uploads/presign` with the `filename`, `mime_type`, `size` and `channel_id`. You get an address in `signed_url`, which works for an hour.
2. `PUT` the bytes to that address, with the same content type.
3. `PATCH /api/uploads/{id}/finalize`. If the answer is `202`, the storage isn't done yet, so ask again after a moment.

The biggest file allowed depends on the site.

## Events

The HTTP API answers questions. To hear about new messages as they come, connect to the [WebSocket](/reference/websocket).

## Browsing it on your own server

If you run Slyng from source or can reach the port of the API directly, `/reference` on that port shows all requests in the browser. It is `http://localhost:5175/reference` unless you changed the port. A site that follows the [hosting guide](/hosting) doesn't show that page to the public.
