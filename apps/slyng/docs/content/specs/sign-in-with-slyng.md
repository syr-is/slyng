---
title: Sign in with Slyng
description: How any website lets people sign in with their Slyng site, or another site that offers the same, using OpenID Connect with a code and PKCE.
status: planned
since: '1.4'
order: 6
spec: '0.1'
---

With Sign in with Slyng, a website can offer a button that takes people to a site, asks them what they want to share, and brings them back signed in. It is made for a bot's [dashboard](/specs/dashboards) opened outside the app, and works for any other website.

The name on the button is Slyng's. Other software can offer the same thing under its own name, and everything on this page then applies to it. A website finds what it needs through [discovery](#discovery), so it doesn't have to know which software answers.

It is [OpenID Connect](https://openid.net/specs/openid-connect-core-1_0.html) with a small set of choices, so that existing libraries can be used. This page says which choices, and what is added.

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

Every website belongs to a bot account, in Slyng under `/developers`. If you don't need a bot, make one anyway and never add it to a server. The creator sets:

| Setting                  | Rule                                                                          |
| ------------------------ | ----------------------------------------------------------------------------- |
| `redirect_uris`          | Up to 10 full addresses. `https` only, without `#`                            |
| `client_type`            | `confidential` if the website has a server that keeps a secret, else `public` |
| `backchannel_logout_uri` | Optional. Where the site tells the website that someone ended the connection  |

- `client_id` is the DID of the bot. That keeps the private ID the same here and inside the app.
- A confidential website gets a secret, shown once. The site stores only its hash. There can be two at a time, so that you can replace one without an outage.
- Redirect addresses are compared **character by character**. There are no wildcards, and adding `?` or a slash makes it another address.
- One exception is for programs on a person's own computer: for `http://127.0.0.1` and `http://[::1]` the port may differ, as in [RFC 8252](https://www.rfc-editor.org/rfc/rfc8252).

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
	"code_challenge_methods_supported": ["S256"],
	"scopes_supported": ["openid", "slyng.server", "slyng.site", "slyng.root"],
	"backchannel_logout_supported": true,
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
- `state` and `nonce` are required, with at least 16 random characters each.
- `response_type` MUST be `code`. The implicit flow and passwords sent to the website don't exist here.
- If `client_id` or `redirect_uri` is wrong, the site MUST show the error itself and MUST NOT send the browser anywhere.

### 2. The person decides

They sign in if they haven't, and pick the account if there are several. Then the site shows its [permission screen](/specs/bot-grants#the-permission-screen), with the website's domain in full. For `openid` alone it's a short screen that says the website learns nothing except that it's the same person each time.

Someone who approved the same or more before is sent on without a screen, unless the website asks with `prompt=consent`. This never happens for `slyng.root`, or for a redirect address on the person's own computer, because any program there could pretend to be this one. The screen MUST NOT be shown in a frame.

### 3. Back with a code

```text
https://bot.example/signed-in?code=…&state=…&iss=https%3A%2F%2Fchat.example
```

The website MUST check that `state` belongs to this browser, and that `iss` is the site it sent the person to ([RFC 9207](https://www.rfc-editor.org/rfc/rfc9207)). A code works once, for 60 seconds, and only for the `client_id`, `redirect_uri` and `code_challenge` it was made for. If a code is used twice, the site MUST end what came from the first use.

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

`scope` is what the person allowed, which can be less than was asked for. The access token only works for `/oauth/userinfo`, which gives the same claims in their current state. There are no refresh tokens: when it has run out, send the person over again.

## Scopes and claims

The scopes are the [four identities](/specs/bot-grants#four-ways-to-know-someone) a bot can ask for:

| Scope          | Identity  | Claims it adds                                                                   |
| -------------- | --------- | -------------------------------------------------------------------------------- |
| `openid`       | `private` | `sub`, the private ID                                                            |
| `slyng.server` | `server`  | `slyng_server`: the server the person picked, with their profile and roles there |
| `slyng.site`   | `site`    | `slyng_did`: their DID                                                           |
| `slyng.root`   | `root`    | `slyng_proof`: a presentation signed by the root key                             |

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
- An email address is never included. There is no claim for it.
- `slyng_proof` is a presentation as in [Credentials](/specs/credentials), made for this website and this `nonce`. The person approves it at the home of their root key, each time.
- **Signing in doesn't let a bot do anything.** To post or moderate for someone, the bot needs a [grant](/specs/bot-grants#asking) of its own.

## Checking the ID token

The website MUST check all of this, and libraries do most of it:

1. The header says `EdDSA`. Refuse `none` and everything else.
2. The signature fits a key from the site's `jwks_uri`, chosen by `kid`.
3. `iss` is the site it asked, and `aud` is exactly its own client ID.
4. `exp` is in the future and `iat` isn't more than 5 minutes ago.
5. `nonce` is the one it sent from this browser.

After that, it starts a session of its own. An account is the pair of `iss` and `sub`. Two sites could use the same `sub`, so `sub` alone isn't enough.

## Ending it

- **Settings → Connections** lists each website with what it can see and when it was last used. **Remove** ends it at once: access tokens stop working, and the next sign-in asks again.
- If the website has a `backchannel_logout_uri`, the site sends it a signed logout token, as in [OpenID Connect Back-Channel Logout](https://openid.net/specs/openid-connect-backchannel-1_0.html). The website MUST then end that person's sessions. The address comes from a stranger, so the site follows it with the same [limits](/specs/key-status#who-does-the-asking) as for hosts, and doesn't follow redirects.
- A website can end an access token itself at `/oauth/revoke`.
- What a website already copied stays with it. The site can't take that back, and the screen says so.

## Errors

They are the ones of OAuth and OpenID Connect:

| Error                                | When                                                      |
| ------------------------------------ | --------------------------------------------------------- |
| `access_denied`                      | The person said no                                        |
| `invalid_request`                    | Something is missing, such as `code_challenge` or `nonce` |
| `invalid_scope`                      | A scope this site doesn't know, or `openid` is missing    |
| `unsupported_response_type`          | Anything other than `code`                                |
| `invalid_client`                     | Wrong secret, or the bot was deleted                      |
| `invalid_grant`                      | The code is old, used, or for another address or verifier |
| `login_required`, `consent_required` | `prompt=none` was asked for and a screen is needed        |
| `temporarily_unavailable`            | The person's home didn't answer                           |

## Security

- **A stolen code** is useless without the verifier, which never leaves the website that started.
- **Open redirects** are prevented by comparing the whole address. A website MUST NOT have a redirect address that forwards to wherever a parameter says.
- **Mixing up sites** is caught by `iss`, which matters once a website is registered at more than one.
- **The site is trusted.** It can sign anyone in as any of its own people. Only `slyng.root` gives proof that doesn't depend on it.
- **Following people around.** Two websites can't compare private IDs. They can still compare whatever people type in, or a DID if both ask for it.

## Open questions

- EdDSA isn't supported by every OpenID Connect library. Is that worth offering ES256 too?
- Should a website be able to ask for sign-in and a grant on one screen?
- Registering at each site doesn't scale to a website that wants to accept all of them. Could a signed file on the website replace it, without making it easy to pose as somebody else?

## Changes

- **0.1**: first version.
