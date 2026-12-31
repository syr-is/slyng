---
title: What Slyng is
description: What Slyng does, how sites, servers and accounts fit together, and what to know before you choose where to sign up.
status: available
since: '1.0'
order: 0
---

Slyng is a chat app for groups of people. You join servers, talk in their channels, call each other and send direct messages. If you have used Discord, most of it will feel familiar.

Two things are different. Slyng is open source, so anyone can run their own copy. And your account is an identity built on a key, which you can take with you to another copy.

## Sites and servers

These two words are easy to mix up, so these docs use them strictly.

- A **site** is one installation of Slyng, at its own web address. `https://app.slyng.gg` is one site, and a friend may run another at `https://chat.example.com`.
- A **server** is a community inside a site, with its own channels, members and roles. One site can hold many servers.

```mermaid
flowchart TD
  A["Site: chat.example.com"] --> B["Server: Book club"]
  A --> C["Server: Football team"]
  B --> D["Text channel: general"]
  B --> E["Voice channel: Reading room"]
```

Servers and messages stay on the site where they were made. To talk in a server, you open the site it is on and sign in there. You can do that with an account from another site, because sites recognise each other's identities. [Sign-in](/identity/sign-in) explains how.

## Choosing a site

Whoever runs a site keeps its messages and files, and can read everything that isn't encrypted. Choose a site run by somebody you trust, or [run your own](/hosting). [Privacy](/using/privacy) lists what the host can and can't see.

## What it doesn't do

- Channels in a server and group conversations are not end-to-end encrypted. Only direct messages between two people can be, and you turn it on for each conversation.
- An account file holds your profile, posts and files. It doesn't hold your messages, servers or friends list.
- Calls can't be recorded in Slyng.
- There is no app in the App Store or Google Play. [Get the apps](/start/apps) says what works on each device.

## Where to go next

Go to [First steps](/start/first-steps) to make an account, or to the [glossary](/start/glossary) when a word is unclear.
