---
title: Credentials, explained
description: How you could show something that a server, employer or website says about you, and prove it in a place that has never heard of them.
status: planned
since: '1.4'
order: 7
---

Your DID proves that you are the same one as last time. It doesn't say that you finished a course, moderate a big server or work somewhere. For that, somebody who knows has to say it, in a form that others can check. This is a **credential**.

None of this works in Slyng 1.3. This page explains the plan.

## Three people and two documents

Think of a diploma. The school gives it to you, you keep it, and an employer looks at it without phoning the school.

```mermaid
flowchart LR
    I["Issuer<br/>says something about you"] -->|"credential"| H["You<br/>keep it"]
    H -->|"presentation, for this one time"| V["Verifier<br/>checks it"]
```

- A **verifiable credential** is a statement about you with the issuer's signature. An issuer can be a site, a server, a bot or a person.
- A **verifiable presentation** is what you show. It contains the credentials that you picked, the name of the party you show it to, and a code that works once. You sign it, which proves that the credential is about you and that you didn't find it somewhere.

Both are [W3C standards](https://www.w3.org/TR/vc-data-model-2.0/), so other software can read them too.

## An example: your professional profile

Ines has a profile on a career website, `careers.example`. She is also in a Slyng server for designers, where a bot gives a role to people with a confirmed profile.

1. In the server, Ines presses **Confirm my profile**.
2. The bot asks for a statement that this profile is hers, addressed to `careers.example`.
3. Her home shows her exactly what will be signed, and for whom. She confirms with her password, or on her own device.
4. The career website checks the signature and sees that the profile's owner wants to be linked to this identity. Ines confirms it there as well.
5. The website gives her a credential: "This identity owns this profile."
6. She shows it to the server, and gets the role.

The bot never learns her password on the website. The next time somebody wants to see the credential, Ines is asked again. There will be no "always allow" for statements signed with the root key.

## Consent at both ends

- **Receiving:** nobody can put a credential in your account. You see what it says and accept or refuse it.
- **Keeping:** credentials are private. They don't appear on your profile unless you put them there.
- **Showing:** you see who asks and which credentials they want, and you can refuse.

## What "valid" means

A check answers a few plain questions: did this issuer sign it, is it about the person showing it, is it still in its time, and has the issuer taken it back?

It doesn't answer whether the issuer is **right**, or worth listening to. Anyone can issue a credential that says "expert". So a server chooses which issuers it believes, and apps show the issuer's name next to the claim.

## Why this builds on one identity

A credential is tied to a DID. If you use the same identity for years, your credentials stay useful on each new site, and after you [move to another home](/identity/moving). That is a real reason to keep one identity.

It has a price as well. Everyone who sees a credential learns the DID in it, so two of them can compare. You also can't show half a credential in this version: if it has your employer and your birthday, the reader gets both. Good issuers make small credentials.

If you keep a separate identity for something private, don't collect credentials there that name you.

## For developers

The formats, checks and error codes are in the [credentials specification](/specs/credentials).
