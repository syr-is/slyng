---
title: Sign in with Slyng
description: How any website lets people sign in with their Slyng site, or another site that offers the same, using OpenID Connect with a code and PKCE.
status: available
since: '1.4'
order: 6
spec: '0.1'
---

With Sign in with Slyng, a website can offer a button that takes people to a site, asks them what they want to share, and brings them back signed in. It is made for a bot's [dashboard](/specs/dashboards) opened outside the app, and works for any other website.

The name on the button is Slyng's. Other software can offer the same thing under its own name, and everything on this page then applies to it. A website finds what it needs through [discovery](#discovery), so it doesn't have to know which software answers.

It is [OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html) with a small set of choices, so that existing libraries can be used. This page says which choices, and what is added. To add it to your website, start with [the guide](/bots/sign-in).

## Is this the right one?

Slyng already has [sign-in between sites](/specs/platform-sign-in), which works today. They do different jobs:

|                        | Sign in with Slyng                             | Sign-in between sites                                |
| ---------------------- | ---------------------------------------------- | ---------------------------------------------------- |
| Made for               | Dashboards and ordinary websites               | Chat apps and other places people post from          |
| Who answers            | A site where the website is registered         | The home of the person's identity                    |
| Registration           | Once, at the site                              | None                                                 |
| The website learns     | A private ID, and more only if approved        | The person's DID, always                             |
| The website gets       | Proof of who signed in                         | A key at the person's home that signs content for it |
| Needs special software | No, any OpenID Connect library that does EdDSA | Yes, for DIDs and key rotation                       |

If you only want to know who somebody is, use this one.

## Registering

Every website belongs to a bot account, in Slyng under `/developers`. If you don't need a bot, make one anyway and never add it to a server. The creator, or an admin of the bot's [team](/bots/teams), sets, under **Sign-in**:

| Setting                  | Rule                                                                                       |
| ------------------------ | ------------------------------------------------------------------------------------------ |
| `redirect_uris`          | Up to 10 full addresses. `https` only, without `#`, and not on the site's own domain       |
| `client_type`            | `confidential` if the website has a server that keeps a secret, else `public`              |
| `backchannel_logout_uri` | Optional, `https` only. Where the site tells the website that someone ended the connection |

- `client_id` is the DID of the bot. That keeps the private ID the same here and inside the app. If the bot gets a [new ID](/specs/post-quantum), the older one goes on working, and `aud` is always the one that the website used.
- A confidential website gets a secret, shown once. The site stores only its hash. There can be two at a time, so that you can replace one without an outage.
- A [sandbox](/bots/sandboxes) of a bot is a client of its own, with its own `client_id`, secrets and addresses. Its redirect addresses can also start with `http://localhost` or `http://127.0.0.1`, and only the people who make or test the bot can sign in. Everyone else gets a page that says so.
- Redirect addresses are compared **character by character**. There are no wildcards, and adding `?` or a slash makes it another address.
- One exception is for programs on a person's own computer: for `http://127.0.0.1` and `http://[::1]` the port may differ, as in [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252). Outside a sandbox, only `public` clients can register these.

Registration is per site. A website that wants people from several sites registers at each and asks "Which site do you use?". People whose identity lives somewhere else can still sign in: the site sends them to their home first, as it does today.

## Discovery

Each site publishes `/.well-known/openid-configuration`:

```json
{
	"issuer": "https://chat.example",
	"authorization_endpoint": "https://chat.example/oauth/authorize",
	"token_endpoint": "https://chat.example/oauth/token",
	"userinfo_endpoint": "https://chat.example/oauth/userinfo",
	"revocation_endpoint": "https://chat.example/oauth/revoke",
	"jwks_uri": "https://chat.example/oauth/jwks.json",
	"response_types_supported": ["code"],
	"response_modes_supported": ["query"],
	"grant_types_supported": ["authorization_code"],
	"subject_types_supported": ["pairwise"],
	"id_token_signing_alg_values_supported": ["EdDSA"],
	"token_endpoint_auth_methods_supported": ["client_secret_basic", "none"],
	"revocation_endpoint_auth_methods_supported": ["client_secret_basic", "none"],
	"code_challenge_methods_supported": ["S256"],
	"scopes_supported": ["openid", "slyng.server", "slyng.site"],
	"claims_supported": ["sub", "auth_time", "nonce", "slyng_server", "slyng_did"],
	"prompt_values_supported": ["none", "consent"],
	"request_uri_parameter_supported": false,
	"backchannel_logout_supported": true,
	"backchannel_logout_session_supported": false,
	"authorization_response_iss_parameter_supported": true
}
```

The keys at `jwks_uri` are the ones under `authentication` in the site's DID document at `/.well-known/did.json`, written as JWK. A website MUST NOT take a site address from a stranger and use it without checking that it is registered there.

## The flow

```mermaid
sequenceDiagram
    participant P as Person
    participant W as Website
    participant S as Site
    P->>W: Sign in with Slyng
    W->>S: Browser goes to /oauth/authorize
    S->>P: Sign in, if needed
    S->>P: Permission screen
    P->>S: Allow
    S->>W: Browser comes back with a code
    W->>S: Code and verifier to /oauth/token
    S-->>W: ID token
    W->>W: Checks it, starts a session
```

### 1. Send the person over

```text
https://chat.example/oauth/authorize
  ?response_type=code
  &client_id=did%3Asyr%3Az6Mk…
  &redirect_uri=https%3A%2F%2Fbot.example%2Fsigned-in
  &scope=openid%20slyng.server
  &state=…
  &nonce=…
  &code_challenge=…
  &code_challenge_method=S256
```

- `code_challenge` is required from everyone, with `S256` only ([RFC 7636](https://www.rfc-editor.org/rfc/rfc7636)).
- `state` and `nonce` are required, with at least 16 and at most 1000 characters each, chosen at random.
- `response_type` MUST be `code`. The implicit flow and passwords sent to the website don't exist here.
- `prompt` can be `none` or `consent`. Other values are refused, and so are `max_age`, `claims`, `id_token_hint`, `registration`, `request` and `request_uri`, because ignoring them would mislead the website. Parameters that OAuth doesn't know are ignored.
- If `client_id` or `redirect_uri` is wrong, the site MUST show the error itself and MUST NOT send the browser anywhere.

### 2. The person decides

They sign in if they haven't, and come back to this step. Then the site shows its permission screen, with the name of the bot, who made it and the website's domain in full. They also choose how long it lasts: one day, 30 days, 90 days or until they remove it. For `openid` alone it's a short screen that says the website learns nothing except that it's the same person each time.

Someone who approved the same or more before is sent on without a screen, unless the website asks with `prompt=consent`. The website MUST be at the same origin as then. This never happens for a redirect address on the person's own computer, because any program there could pretend to be this one. The screen MUST NOT be shown in a frame, and the site MUST refuse an approval that comes from any page other than its own.

### 3. Back with a code

```text
https://bot.example/signed-in?code=…&state=…&iss=https%3A%2F%2Fchat.example
```

The website MUST check that `state` belongs to this browser, and that `iss` is the site it sent the person to ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)). A code works once, for 60 seconds, and only for the `client_id`, `redirect_uri` and `code_challenge` it was made for. If a code is used twice, the site MUST end what came from the first use. A wrong `redirect_uri` or `code_verifier` uses it up as well.

### 4. Swap the code

```bash
curl https://chat.example/oauth/token \
  -u "$CLIENT_ID:$CLIENT_SECRET" \
  -d grant_type=authorization_code \
  -d code="$CODE" \
  -d redirect_uri=https://bot.example/signed-in \
  -d code_verifier="$VERIFIER"
```

The client ID contains colons, so it has to be URL-encoded first, as OAuth asks for. A public website leaves out `-u` and sends `client_id` as a field.

```json
{
	"token_type": "Bearer",
	"access_token": "…",
	"expires_in": 3600,
	"scope": "openid slyng.server",
	"id_token": "eyJhbGciOiJFZERTQSIs…"
}
```

The access token only works for `/oauth/userinfo`, which gives the same claims in their current state. There are no refresh tokens: when it has run out, send the person over again.

`/oauth/token`, `/oauth/userinfo`, `/oauth/revoke` and the two documents answer pages from every origin, so that a public website can use them from the browser. They never look at cookies.

## Scopes and claims

`openid` is always needed. A website can add one of the other two:

| Scope          | Identity  | Claims it adds                                                                |
| -------------- | --------- | ----------------------------------------------------------------------------- |
| `openid`       | `private` | `sub`, the private ID                                                         |
| `slyng.server` | `server`  | `slyng_server`: the server the person picked, with their name and roles there |
| `slyng.site`   | `site`    | `slyng_did`: their DID                                                        |

```json
{
	"iss": "https://chat.example",
	"sub": "pid_…",
	"aud": "did:syr:z6Mk…",
	"iat": 1802260800,
	"exp": 1802261100,
	"auth_time": 1802260790,
	"nonce": "…",
	"slyng_server": {
		"id": "server:books",
		"name": "Book club",
		"display_name": "Ines",
		"roles": [{ "id": "role:hosts", "name": "Hosts" }]
	}
}
```

- `sub` is always the private ID, whatever else is approved, so an account on the website stays the same if the person shares more later.
- `slyng_server` can only be a server that the bot is in too. If one of them leaves it, the access token stops working, and the next sign-in asks again.
- An email address is never included. There is no claim for it.
- **Signing in doesn't let a bot do anything.** What a bot may do for someone is a separate question, which is asked separately.

## Checking the ID token

The website MUST check all of this, and libraries do most of it:

1. The header says `EdDSA`. Refuse `none` and everything else.
2. The signature fits a key from the site's `jwks_uri`, chosen by `kid`.
3. `iss` is the site it asked, and `aud` is exactly its own client ID.
4. `exp` is in the future and `iat` isn't more than 5 minutes ago.
5. `nonce` is the one it sent from this browser.

[`@slyng/bot`](/bots/sign-in#without-a-library) has a function that does all of it.

After that, it starts a session of its own. An account is the pair of `iss` and `sub`. Two sites could use the same `sub`, so `sub` alone isn't enough.

## Ending it

- **Settings → Connections** lists each website with what it can see and when it was last used. **Remove** ends it at once: access tokens stop working, and the next sign-in asks again.
- If the website has a `backchannel_logout_uri`, the site sends it a signed logout token, as in [OpenID Connect Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html). Its header says `logout+jwt`, and it is valid for two minutes. The website MUST check it like an ID token, and then end that person's sessions. `aud` is a list if the bot got a new ID, with the older one in it.
- The address comes from a stranger. So the site MUST NOT call private or reserved addresses, MUST connect to the address that it checked, and MUST NOT follow redirects. Slyng waits up to 10 seconds, and tries again after 10 and 60 seconds unless the answer was `200`, `204` or `400`.
- A website can end an access token itself at `/oauth/revoke`.
- What a website already copied stays with it. The site can't take that back, and the screen says so.

## Errors

They are the ones of OAuth and OpenID Connect:

| Error                                | When                                                                              |
| ------------------------------------ | --------------------------------------------------------------------------------- |
| `access_denied`                      | The person said no                                                                |
| `invalid_request`                    | Something is missing, such as `code_challenge` or `nonce`                         |
| `invalid_scope`                      | A scope this site doesn't know, both of the optional ones, or `openid` is missing |
| `unsupported_response_type`          | Anything other than `code`                                                        |
| `unsupported_grant_type`             | Anything other than `authorization_code`                                          |
| `invalid_client`                     | Wrong secret, or the bot was deleted                                              |
| `invalid_grant`                      | The code is old, used, or for another address or verifier                         |
| `invalid_token`                      | At `/oauth/userinfo`, when the access token has ended                             |
| `login_required`, `consent_required` | `prompt=none` was asked for and a screen is needed                                |
| `temporarily_unavailable`            | The person's home didn't say what they are called                                 |

## Security

- **A stolen code** is useless without the verifier, which never leaves the website that started.
- **Open redirects** are prevented by comparing the whole address. A website MUST NOT have a redirect address that forwards to wherever a parameter says.
- **Mixing up sites** is caught by `iss`, which matters once a website is registered at more than one.
- **The site is trusted.** It can sign anyone in as any of its own people.
- **Following people around.** Two websites can't compare private IDs. They can still compare whatever people type in, or a DID if both ask for it.

## Open questions

- EdDSA isn't supported by every OpenID Connect library. Is that worth offering ES256 too?
- Should a website be able to ask for sign-in and a grant on one screen?
- Registering at each site doesn't scale to a website that wants to accept all of them. Could a signed file on the website replace it, without making it easy to pose as somebody else?

::: draft
A fourth scope, `slyng.root`, would add `slyng_proof`: a presentation as in the draft for [credentials](/specs/credentials), signed by the person's root key. It would prove who someone is without trusting the site. Slyng doesn't offer it, and answers it with `invalid_scope`.
:::

## Changes

- **0.1**: first version. Before Slyng 1.4 had it, this text also had the scope `slyng.root`, allowed both optional scopes at once, and had fewer errors.
