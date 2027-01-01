---
title: Key trees, explained
description: How your root key lets sites, devices and bots act for you with limits, how others check that, and what it means when a key ends.
status: available
since: '1.4'
order: 2
---

Think of a company. The owner has every right. She doesn't sign each delivery herself, so she lets a manager sign for one shop, and the manager lets a clerk accept parcels until Friday. If the clerk leaves, the owner's signature is still good, and so are the parcels that were accepted before.

A key tree works in the same way. The root key is at the top, and every key below it has a signed note that says what it may do, where and until when. This note is called a **grant**.

## The levels

The first level is a site. When you [sign in to a site](/identity/sign-in), your root key approves one key for that site. The approval has no limits besides the site, no end date, and nothing below it.

Your devices and the bots you allow come below that key, and have limits:

```mermaid
flowchart TD
    R["Your root key"]
    A["Key for chat.example"]
    B["Key for games.example"]
    L["Your laptop<br/>until you sign out"]
    M["A bot<br/>may send messages in Book club, 30 days"]
    R --> A
    R --> B
    A --> L
    A --> M
```

- **A key can only pass on what it has.** A bot that may send messages in one server can't let another program ban people.
- **Everybody makes their own key.** Only the public half goes into the grant, so no secret has to be sent around.
- **A key belongs to one site.** The key for `chat.example` is useless on `games.example`. If a bot wants to act for you in both places, it asks twice.

::: draft
All of this works on one site, which keeps the keys below its own and checks them itself. Checking them from another site is still an idea, and so are keys further down than devices and bots. The next section and the parts about your home below describe how that would work.
:::

## Why copies of the tree can differ

::: draft
Your home would keep your whole tree. Each site keeps the branches that grow on it, because it has to know them to do its job. So there are copies on different computers, run by different people.

They can disagree for ordinary reasons. You stopped a bot on `chat.example` a second ago and your home hasn't heard yet, or your home was offline for an hour. They can also disagree because someone hides something.

That's why each grant names the **host** that answers for it. If you want to know whether the bot's key above still counts, you ask `chat.example`. For that site's own key, you ask your home.
:::

## Expired and revoked are different

| What happened                         | Can the key do something new? | What about the messages it already signed? |
| ------------------------------------- | ----------------------------- | ------------------------------------------ |
| **Expired**: its time ran out         | No                            | Still good                                 |
| **Ended**: you don't need it any more | No                            | Still good                                 |
| **Misused**: someone else had it      | No                            | Not trusted from the day you choose        |

If a key stops, all keys below it stop too.

A signature alone doesn't prove when it was made, since a thief can write any date. So the site that accepts a message adds a receipt with its own time and signature.

## Verified up to a point

To check a message, software follows the tree from the key that signed it up to your root key. On one site, that site knows all of it. The result is at every message, under **Who signed this**.

::: draft
If the message comes from elsewhere, each host on the way has to be asked. Suppose that your home doesn't answer:

- the signature on the message is good
- the site says that the bot's key was allowed and hadn't been revoked
- nobody can say right now whether you have revoked the site's key

The honest answer is "Verified up to `chat.example`". Software must never show it the same way as a full check.

This is about showing old messages. For **doing** something new, a site has to refuse if a host above doesn't answer. There is one exception, which lets people go on chatting for up to a day while their home is down.
:::

## Bots, and how much they learn about you

A bot that acts for you gets a place in your tree, with your permission. A bot that only needs to remember you doesn't. When you open its dashboard, the site gives it a **private ID**, made for you and this one bot. Two bots that compare their lists can't see that they both know you.

Messages that a bot sends for you say so, such as "Ines, through Scorekeeper". The site decides that by looking at which key was used, so a bot can't leave it out.

## What it won't solve

- A bot can misuse what you allowed for as long as the grant lasts. Short times and few permissions limit the damage.
- If your home holds your root key, you still trust the people who run it.
- A dishonest site can hide things that happened on it, or put wrong times on them. It can't invent something in your name on another site.
- A signature proves which key was used. It doesn't prove who was sitting at the keyboard.

## The exact rules

- [Key trees](/specs/key-trees): grants, limits and who may read a tree
- [Key status and verification](/specs/key-status): ending keys, receipts and checks
- [Bot grants](/specs/bot-grants): what bots may ask for, and what they never get
- [Signed actions](/specs/signed-actions): messages and "Who signed this"
