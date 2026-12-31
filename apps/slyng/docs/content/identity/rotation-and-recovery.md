---
title: Recovery and new keys
description: What to do if you forgot your password, if somebody got into your account, or if your root key itself may have been stolen.
status: available
since: '1.0'
order: 6
---

| What happened                                 | What helps                                               |
| --------------------------------------------- | -------------------------------------------------------- |
| You forgot your password                      | Your recovery code                                       |
| Someone may know your password                | Change it, add two-factor sign-in, maybe replace the key |
| One site did something it shouldn't have      | Revoke that site under **Settings → Connections**        |
| Your home or an old export got into bad hands | Replace the root key                                     |

## Forgotten password

When you made your account, Slyng showed you a **recovery code** once. On the sign-in page, choose **Forgot your password?**, then enter your username, the code and a new password. If you have two-factor sign-in, you need that as well.

You are signed out everywhere else on this site, and get a new code. The one you used stops working.

The code opens a second locked copy of your root key. The site stores that copy and doesn't know the code, so nobody can help you if you lose both the code and the password. Check now, under **Settings → Security**, that you have one. Accounts from before Slyng 1.1 have none until you make it.

## Someone knows your password

Change it under **Settings → Security**. This locks the key with the new password and ends every other session on this site. Then:

- Sessions on **other** sites don't end. Look at **Settings → Connections** for sites that you don't know, and revoke them.
- Files that you exported earlier still open with the old password.
- Add an authenticator app or a passkey. It is asked for in addition to your password.

If the person could have opened your key or an export with that password, a new password isn't enough, because the key is still the same.

## Replacing the root key

A new root key can take over while your DID stays the same. The old key signs a statement that names the new one, and your home publishes the list of these statements. Anyone can start from the key in your DID and follow the list to the current one.

```mermaid
flowchart LR
    D["Key in your DID"] -->|"signs the second key"| S["Second key"]
    S -->|"signs the third key"| T["Third key, current"]
```

In 1.3 there is no button for this. It is an API call on your home, made while signed in:

```text
POST /api/identity/rotate
```

```json
{
	"mode": "aegis",
	"password": "your password"
}
```

With two-factor sign-in the call also needs the second proof. The answer contains a **new recovery code**, and the old one stops working, so save it. Your home signs the approvals of your sites again with the new key. Export your account again too, since older files hold the old key.

If the key is on your own device, you have to sign the statement yourself, and send it with `"mode": "external"`. Syner can't make these statements yet.

::: planned 1.4
An account with a [new ID](/specs/post-quantum) has two root keys. The same call replaces both, and both sign the handover. The list then starts from the record behind the ID.
:::

### What it does and doesn't do

- A Slyng site learns about the new key when you next sign in there. From then on it refuses the old one, along with anyone who tries to continue from it.
- A site that you never return to doesn't find out.
- The old key signs the handover. A thief who has it could make a handover of their own, and a site believes the first one that it sees. So act quickly, and sign in to the sites you care about.
- If you **lost** the root key, there is nothing left to sign with. A recovery code helps with a forgotten password, but nothing can replace a key that no longer exists.
- syr doesn't support this. It plans on one key for the whole life of an identity, so its software expects the first key. A registry run with syr's software refuses new entries from you after the change.

## Expired or revoked

Site approvals in 1.3 have no end date. They hold until you revoke them. For a revoked approval, the list at your home shows when that happened, so older signatures can be judged by their date.

::: draft
Keys further down could have an end date. An **expired** key can't do anything new, and what it signed in its time stays good. A **revoked** key can be marked as ended, which means the same, or as misused since a certain day. Then everything it signed from that day on stops counting. The rules are in [Key status](/specs/key-status).
:::
