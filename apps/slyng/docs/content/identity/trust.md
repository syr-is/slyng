---
title: Trust, and one identity or several
description: What a stable ID proves about someone, what it doesn't, why people keep one identity, and when a second one is the better choice.
status: available
since: '1.2'
order: 8
---

An ID with a key behind it answers one question very well: is this the same one as last time? It doesn't say whether that someone is honest, or what their name is. Trust still comes from people, and a stable ID gives them something to attach it to.

## What you can rely on today

- **It's the same identity.** A Slyng site [checks proof](/identity/sign-in#how-the-site-checks-that-it-is-you) from the identity itself when someone signs in from another home that supports it. It doesn't need to know or trust that home.
- **A move doesn't change it.** Someone who changes homes keeps their DID, and so keeps their roles, friends and bans on your site.
- **A bot is labelled.** The site marks its account as a bot, so it can't pose as a person by leaving that out.
- **No site can hand your account to another.** A key for one site isn't accepted elsewhere.

## What you can't conclude

- **Nothing about the real person.** A name and a picture are only claims.
- **Not that it's their only identity.** A new DID costs nothing. After a ban, somebody can come back with a new one.
- **Chat messages aren't signed** by the people who wrote them, except in [encrypted direct messages](/using/encrypted-messages). Otherwise you rely on the site to show who wrote what. Profiles and posts are signed, with a key that the author's home holds.
- **Slyng has no score.** No site gives out points for good behaviour, and there is no shared list of bad people.

## Layers of trust

syr's design describes trust in layers, and Slyng follows it. The bottom one is open to everyone, and each further layer adds something that others say about you. Nobody has to have the upper ones, and a site decides for itself which it asks for.

```mermaid
flowchart BT
    A["Anyone can have an identity<br/>works today"] --> B["Others vouch for you<br/>a server, a club, an employer<br/>planned for 1.4"]
    B --> C["Proof of a legal identity<br/>only if someone issues it and you want it"]
```

The upper layers need [credentials](/identity/credentials), which are planned for 1.4. Slyng won't check anyone's passport. It only plans the format in which someone else could confirm that they did.

## Why people keep one identity

Slyng doesn't force anyone to have a single identity, and couldn't. It tries to make keeping one the easier way:

- You sign in to a new site without another account and password.
- Your profile, posts, emoji and GIFs are there already, and change everywhere at once.
- What you have built up comes along: in a server you are the member who has been around for two years.
- You can leave a home without starting over, so there is less reason to make a spare account.

This also gives moderators something to work with. An identity that people have known for a long time has something to lose. A brand-new one isn't suspicious by itself, since everybody starts there, but it's reasonable to give it fewer powers at first. [Roles](/using/roles) are the way to do that.

## The price: people can connect the dots

A reputation that follows you is the same thing as a trail that follows you.

- Two sites that compare notes can tell that you use both.
- Your home publishes [which sites you approved](/identity/dids#what-a-did-tells-others).
- Bots see the same DID in every server where they meet you.
- A mistake can follow you to a place where it doesn't matter.

There is no setting in 1.3 that hides this while you use a single identity.

## When a second identity is right

Make a separate one if a connection between two parts of your life could hurt you: work and private life, a support group, activism, a hobby you'd rather not explain, or a home where you aren't safe. This is a normal use of Slyng, and you don't owe anybody an explanation.

For the separation to hold:

- Use a different home, or at least a different username, picture and password.
- Don't add the same friends, and don't list both in a registry.
- Remember that whoever runs a site can see your internet address, and that your writing style is yours in both.

A second identity to get around a ban is something else. Moderators may ban that one too.

## Bots and trust

A bot has its own DID and roles, and does only what those roles allow. A person may have made it for one evening or for years, and Slyng doesn't check who that is. Look at what it asks for before you add it, and give it a small role. [What a bot can see and do](/bots#what-a-bot-can-see-and-do) has more.

::: planned 1.4
Three planned additions make trust easier to check, and give you more say in what is connected:

- [Key trees](/identity/key-trees) show whether a message was signed by a person, or by a bot that they allowed to act for them.
- [Credentials](/identity/credentials) let you show what somebody else says about you, such as "member since 2025", to a place that you choose.
- With [private IDs](/specs/bot-grants), a bot can remember you in its dashboard without learning your DID.

:::
