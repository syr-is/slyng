---
title: Sign in with Slyng
description: Let people sign in to your website with their account on a Slyng site, with a working example that uses an OpenID Connect library.
status: available
since: '1.4'
order: 13
---

Your website can have a button that says "Sign in with Slyng". It takes people to their Slyng site, which asks them whether they want to sign in to your website, and brings them back. You don't need passwords or email addresses of your own.

It works for any website, and it uses OpenID Connect, so there is a library for most languages. The website belongs to a bot of yours. If you don't have one, make one and never add it to a server.

If your website only opens [inside Slyng as a dashboard](/bots/dashboards), you don't need this. The person has the same ID in both, so you can use both for the same accounts.

## Register your website

1. Open `/developers` on the Slyng site, choose the bot, then **Sign-in**.
2. Enter the address that people come back to, such as `https://bot.example/signed-in`. You can enter up to 10, one on each line.
3. Turn off the switch for the secret if your website has no server of its own, such as a page or a program that runs only on people's devices.
4. Save. Then press **Make a secret**, and keep the secret on your server. It is shown only once.

The address has to start with `https` and be on another domain than the Slyng site. Your website has to use exactly the same one, down to the last slash. Programs on a person's computer, which have no secret, can register `http://127.0.0.1/some-path` and use any port. To try a website on your own computer, use a [sandbox](/bots/sandboxes), which also takes `http://localhost`.

Under **Sign-in** you also find the two things your website needs: the address of the site, and your client ID, which is the ID of the bot.

Each Slyng site keeps its own list of websites. To accept people from several sites, register at each and let people choose theirs.

## Choose what to ask for

| Scope                 | What people read                                                           | What you get                                                 |
| --------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------ |
| `openid`              | You don't learn who they are, only that they are the same person each time | `sub`, an ID that only your bot and website get              |
| `openid slyng.server` | You see their profile and roles in one server that they pick               | `slyng_server` with `id`, `name`, `display_name` and `roles` |
| `openid slyng.site`   | You see their ID, their profile and what they do on the site               | `slyng_did`, their DID                                       |

Ask for as little as you can. `openid` is enough for remembering settings or a score. For `slyng.server`, your bot has to be in the server as well.

Signing in doesn't let you do anything for the person in Slyng.

## A working example

The [example](https://github.com/syr-is/slyng/tree/main/examples/sign-in) is a small website in one file. It uses [openid-client](https://github.com/panva/openid-client) for Node.js. These are its important parts.

First it asks the site where everything is:

```js
import * as oidc from 'openid-client';

const config = await oidc.discovery(
	new URL('https://chat.example'),
	process.env.CLIENT_ID,
	undefined,
	oidc.ClientSecretBasic(process.env.CLIENT_SECRET)
);
```

When someone presses the button, it makes three random values, keeps them for this browser, and sends the person to the site:

```js
const checks = {
	pkceCodeVerifier: oidc.randomPKCECodeVerifier(),
	expectedState: oidc.randomState(),
	expectedNonce: oidc.randomNonce()
};
started.set(visitor, checks); // `visitor` is in a cookie of this browser

const url = oidc.buildAuthorizationUrl(config, {
	redirect_uri: 'https://bot.example/signed-in',
	scope: 'openid slyng.server',
	state: checks.expectedState,
	nonce: checks.expectedNonce,
	code_challenge: await oidc.calculatePKCECodeChallenge(checks.pkceCodeVerifier),
	code_challenge_method: 'S256'
});
```

When they come back, the library compares those values, swaps the code for an ID token and checks it:

```js
const checks = started.get(visitor);
started.delete(visitor); // so that it works only once

const tokens = await oidc.authorizationCodeGrant(config, currentUrl, checks);
const { iss, sub, slyng_server } = tokens.claims();
```

Now you know who it is. Start a session of your own, for example with a cookie. Save the account under `iss` and `sub` together, because two sites could use the same `sub`.

With another library, look for these settings:

- The issuer is the address of the site, without a slash at the end.
- The secret is sent with `client_secret_basic`.
- PKCE with `S256`, `state` and `nonce` are always needed.
- ID tokens are signed with `EdDSA`. Some libraries have to be told.

## When someone says no

They come back to the same address, with `error` in place of `code`. `access_denied` means that they refused. Show them your page again, and let them decide when to try once more. The [specification](/specs/sign-in-with-slyng#errors) lists all errors.

Someone who approved your website before comes back without being asked, until the time they chose is over. Add `prompt=consent` if they should see the screen again, or `prompt=none` if you only want to know whether they are still signed in.

## When someone removes your website

People can remove your website in **Settings** under **Connections**. Your access tokens stop working then. To hear about it, enter a second address under **Sign-in**. The site sends a form with a `logout_token` to it, and you end the sessions of that person:

```js
import { verifyLogoutToken } from '@slyng/bot/sign-in';

const { sub } = await verifyLogoutToken(form.get('logout_token'), {
	site: 'https://chat.example',
	clientId: process.env.CLIENT_ID
});
endSessionsOf(sub);
```

Answer with `200` or `204`. If your server doesn't answer, the site tries twice more, after 10 seconds and after another minute.

## Without a library

If you swap the code yourself, [`@slyng/bot`](/reference/bot-library) can check the ID token that you get:

```js
import { verifyIdToken } from '@slyng/bot/sign-in';

const person = await verifyIdToken(answer.id_token, {
	site: 'https://chat.example',
	clientId: process.env.CLIENT_ID,
	nonce
});
```

It checks the signature with the site's key, that the token is from this site and for your website, the nonce, and the time. If something is wrong, it throws a `SignInError` with a `code`: `invalid`, `wrong_site`, `wrong_client`, `wrong_nonce`, `expired`, `unknown_key` or `bad_signature`. You still have to compare `state` and `iss` in the address yourself before you use the code.

## Good to know

- Your client ID stays valid when Slyng gives your bot a [new ID](/specs/post-quantum). `sub` stays the same too.
- There is no email address in what you get, and no way to ask for one.
- If you run Slyng on your own computer, `http://localhost` with another port works too.

The [specification](/specs/sign-in-with-slyng) has every rule.
