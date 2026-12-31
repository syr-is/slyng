---
title: Credentials and presentations
description: How issuers sign statements about someone, how that person shows them to a chosen site once, and how a verifier checks and rejects them.
status: planned
since: '1.4'
order: 7
spec: '0.1'
---

A credential is something that an issuer says about a person or bot. A presentation is how its holder shows it to somebody. [Credentials, explained](/identity/credentials) has the idea without the details.

This is a profile of W3C standards. It chooses among their options, and adds how keys are found for `did:syr` and how a person agrees.

- [Verifiable Credentials Data Model 2.0](https://www.w3.org/TR/vc-data-model-2.0/)
- [Data Integrity 1.0](https://www.w3.org/TR/vc-data-integrity/), with the cryptosuite [`eddsa-jcs-2022`](https://www.w3.org/TR/vc-di-eddsa/)
- [Bitstring Status List 1.0](https://www.w3.org/TR/vc-bitstring-status-list/)

If this page and one of those disagree about their formats, they are right.

::: note
Credentials and presentations are the exception to two of the [shared signing rules](/specs#signing-in-all-of-them). They have the W3C form of `type`, and their signature covers two hashes, as `eddsa-jcs-2022` describes. The [requests](#asking) below follow the shared rules.
:::

## A credential

```json
{
	"@context": [
		"https://www.w3.org/ns/credentials/v2",
		"https://docs.slyng.gg/contexts/credentials-0.1.json"
	],
	"id": "urn:uuid:58172aac-d8ba-4ed8-83dd-0b3aef56cc33",
	"type": ["VerifiableCredential", "ProfileCredential"],
	"issuer": { "id": "did:web:careers.example", "name": "Careers" },
	"validFrom": "2027-03-01T00:00:00Z",
	"validUntil": "2028-03-01T00:00:00Z",
	"credentialSubject": {
		"id": "did:syr:z6Mk…",
		"profile": "https://careers.example/people/ines"
	},
	"credentialStatus": {
		"id": "https://careers.example/status/3#94567",
		"type": "BitstringStatusListEntry",
		"statusPurpose": "revocation",
		"statusListIndex": "94567",
		"statusListCredential": "https://careers.example/status/3"
	},
	"proof": {
		"@context": [
			"https://www.w3.org/ns/credentials/v2",
			"https://docs.slyng.gg/contexts/credentials-0.1.json"
		],
		"type": "DataIntegrityProof",
		"cryptosuite": "eddsa-jcs-2022",
		"created": "2027-03-01T09:00:00Z",
		"verificationMethod": "did:web:careers.example#key-1",
		"proofPurpose": "assertionMethod",
		"proofValue": "z…"
	}
}
```

- `credentialSubject.id` MUST be the DID of the person or bot that it is about. There MUST be exactly one subject.
- `validFrom` and `validUntil` MUST be present, although the W3C model makes them optional.
- `credentialStatus` MUST be present if the credential lasts longer than 24 hours.
- `proof` MUST be a single proof with `proofPurpose` `assertionMethod`. `created` MUST be present.
- An issuer SHOULD make one credential for each fact, because a holder can't show a part of one.
- A credential SHOULD be at most 16 KB.

The second context names the terms that this profile adds. Its file will be published with 1.4. Software MUST keep its own copies of the contexts it knows, and MUST NOT fetch one while checking.

### Making the signature

As in `eddsa-jcs-2022`:

1. Take the document without `proof`, and the proof without `proofValue`. The proof has the document's `@context`.
2. Turn each into text with [RFC 8785](https://www.rfc-editor.org/rfc/rfc8785), and hash each with SHA-256.
3. Join the two hashes, the one of the proof first. Sign these 64 bytes with Ed25519.
4. Write the signature as multibase base58btc in `proofValue`.

## Issuers and their keys

| Issuer   | `issuer.id`                             | Who holds the key                     |
| -------- | --------------------------------------- | ------------------------------------- |
| A site   | `did:web:careers.example`               | The site                              |
| A server | `did:web:chat.example:servers:books`    | The site that the server is on        |
| A bot    | `did:web:chat.example:bots:scorekeeper` | The bot. The site lists its key       |
| A person | Their `did:syr`                         | Their home or device, asked each time |

A credential from a server or bot is therefore only as good as the site it is on. Apps MUST show both, such as "Book club on chat.example". For a bot, the site lists the bot's [own key](/specs/bot-grants#a-key-for-the-bot-itself). A bot MUST NOT issue with its `did:syr`, because software [can't count on](/specs/bot-grants#a-key-for-the-bot-itself) anyone having the root key of that DID.

### did:web

[`did:web`](https://w3c-ccg.github.io/did-method-web/) names a web address. The document of `did:web:careers.example` is at `https://careers.example/.well-known/did.json`, and the one of `did:web:chat.example:servers:books` at `https://chat.example/servers/books/did.json`.

- `verificationMethod` MUST start with the issuer's DID, and MUST be listed under `assertionMethod` in its document.
- The key MUST be an Ed25519 key, as a `Multikey` with `publicKeyMultibase`.
- An issuer that replaces a key keeps the old one listed while credentials signed with it are in use. It MUST remove a stolen key.

### did:syr

- `verificationMethod` is the DID, `#`, and the public key itself: `did:syr:z6MkA…#z6MkB…`. It names the exact key, and stays correct when the root key is replaced later.
- The key MUST be the current root key, found through the [rotation chain](/specs/platform-sign-in#replacing-the-root-key). A key further down isn't enough, whatever its [grant](/specs/key-trees) says.
- A credential signed with a root key that has been replaced MUST be refused. The issuer makes a new one. Otherwise a thief with the old key could issue credentials with an old date.
- So a person's credentials are approved one by one. The ability `credentials.issue` is reserved, and [no site or bot can get it](/specs/bot-grants#never-whatever-anyone-clicks).

## Taking a credential back

An issuer publishes a list with one bit for each credential. It is a credential itself, signed by the same issuer:

```json
{
	"@context": ["https://www.w3.org/ns/credentials/v2"],
	"id": "https://careers.example/status/3",
	"type": ["VerifiableCredential", "BitstringStatusListCredential"],
	"issuer": "did:web:careers.example",
	"validFrom": "2027-03-01T00:00:00Z",
	"validUntil": "2027-03-01T06:00:00Z",
	"credentialSubject": {
		"id": "https://careers.example/status/3#list",
		"type": "BitstringStatusList",
		"statusPurpose": "revocation",
		"encodedList": "uH4sI…"
	},
	"proof": {
		"@context": ["https://www.w3.org/ns/credentials/v2"],
		"type": "DataIntegrityProof",
		"cryptosuite": "eddsa-jcs-2022",
		"created": "2027-03-01T00:00:00Z",
		"verificationMethod": "did:web:careers.example#key-1",
		"proofPurpose": "assertionMethod",
		"proofValue": "z…"
	}
}
```

- The bit at `statusListIndex` is `1` if the credential was revoked. `encodedList` is the GZIP-compressed list as multibase base64url.
- A list MUST have at least 131,072 places, and issuers SHOULD choose places at random. Then a request for the list doesn't show which credential is meant.
- `validUntil` MUST be at most 24 hours after `validFrom`. A verifier MUST NOT use a list after it.
- The list MUST have the same issuer as the credential.
- A verifier MUST stop unpacking a list at 1 MB, since a small file can unpack to a huge one.
- This profile only knows the purpose `revocation`. A credential with another purpose is refused, because its meaning would be lost.
- Issuers without a server of their own, such as people, can use a list that their home hosts for them.

## Asking

Whoever wants to see something signs a request with its own identity. A bot uses its [own key](/specs/bot-grants#a-key-for-the-bot-itself), and its request goes through its site, which checks it before it passes it on:

```json
{
	"type": "syr.presentation-request/0.1",
	"from": "did:syr:z6Mk…",
	"domain": "https://careers.example",
	"challenge": "c2l4dGVlbi1ieXRlcy1vci1tb3Jl",
	"wants": [
		{
			"credential": "ProfileCredential",
			"issuers": ["did:web:careers.example"],
			"why": "To give you the Designer role",
			"required": true
		}
	],
	"return_to": "https://careers.example/slyng/done",
	"issued_at": "2027-03-02T12:00:00Z",
	"expires_at": "2027-03-02T12:10:00Z",
	"signature": "z…"
}
```

- `domain` is the origin that the answer is for. It MUST belong to whoever asks. A bot can only use origins that its creator registered at the site, as with [bot grants](/specs/bot-grants#asking), or the site it is on.
- `return_to` MUST be an `https` address on `domain`. Otherwise a bot could name somebody else's website and receive the answer itself.
- `challenge` MUST have at least 128 random bits, MUST be used once, and MUST belong to the session that started the request.
- A request lasts at most 10 minutes.
- An empty `issuers` means any. To ask for a statement by the person themselves, `issuers` contains only their DID.

## What the person agrees to

**Receiving.** An issuer offers a credential. The holder's home checks it, shows the issuer and every claim, and stores it only if the person accepts. Refusing isn't reported as anything more than a refusal.

**Showing.** The home of the root key, or the device that has it, MUST show:

- who asks, and the `domain` in full
- each credential, with its issuer and every claim that will be visible
- the text of `why`, marked as the words of whoever asks
- that the reader learns the person's DID, and can keep what they see

The person picks what to show and confirms with their password or device, every time. There is no setting to skip this. Nothing may be chosen for them if several credentials fit.

Homes MUST build the presentation themselves. They MUST NOT sign one that was sent to them, or any bytes that the asker chose.

## A presentation

```json
{
	"@context": ["https://www.w3.org/ns/credentials/v2"],
	"id": "urn:uuid:7c0f5e0e-2a7d-4d0b-9a35-0d6f3a0f7f11",
	"type": ["VerifiablePresentation"],
	"holder": "did:syr:z6MkA…",
	"verifiableCredential": [{ "type": ["VerifiableCredential", "ProfileCredential"] }],
	"proof": {
		"@context": ["https://www.w3.org/ns/credentials/v2"],
		"type": "DataIntegrityProof",
		"cryptosuite": "eddsa-jcs-2022",
		"created": "2027-03-02T12:01:00Z",
		"expires": "2027-03-02T12:06:00Z",
		"verificationMethod": "did:syr:z6MkA…#z6MkB…",
		"proofPurpose": "authentication",
		"domain": "https://careers.example",
		"challenge": "c2l4dGVlbi1ieXRlcy1vci1tb3Jl",
		"proofValue": "z…"
	}
}
```

The credential inside is shortened here. A real one is complete, with its own proof.

- `holder` MUST be the subject of every credential in it. Showing credentials about somebody else isn't part of this version.
- The proof MUST have `proofPurpose` `authentication`, one `domain`, a `challenge`, and `expires` at most 5 minutes after `created`.
- It MUST be signed with the current root key of `holder`. A key further down isn't enough.
- It is sent straight to `return_to`, or to the site for the asking bot. It MUST NOT be put into a URL.
- A website answers with an address on `domain` that works once, and the home sends the person's browser there. The website MUST NOT act on the presentation before that browser arrives with the session that the challenge was made for.
- A site MUST check that `holder` is the person that the bot asked, before it hands the presentation to the bot. A bot that uses the site's `domain` MUST only accept presentations that come this way.

What is needed to check `did:syr` keys goes along with it:

```json
{
	"presentation": {},
	"evidence": [{ "did": "did:syr:z6MkA…", "rotations": [] }]
}
```

The verifier checks the evidence like anything else. If it knows a newer rotation chain for the DID, or the home has one, the newer one counts.

## Example: a professional profile

A bot in a server gives a role to people whose profile on `careers.example` is confirmed. Both belong to the same company, so the bot may use that `domain`.

```mermaid
sequenceDiagram
    participant P as Ines
    participant B as Bot
    participant H as Her home
    participant C as careers.example
    P->>B: Confirm my profile
    B->>C: Start, get a challenge
    B->>H: Request, for careers.example
    H->>P: Show what will be signed
    P->>H: Approve with password or device
    H->>C: Presentation with her own statement
    C->>C: Check, and use up the challenge
    C->>P: Is this your profile? (signed in there)
    P->>C: Yes
    C->>H: Offer a ProfileCredential
    H->>P: Accept it?
    P->>H: Accept
    B->>H: Request the ProfileCredential
    H->>P: Show it to the bot?
    P->>H: Approve once more
    H->>B: Presentation
    B->>P: Role given
```

1. The first presentation holds a `ProfileCredential` that Ines issues **about herself**: `issuer` and `credentialSubject.id` are both her DID. Her home makes it and the presentation with one approval. It only says that she claims the profile.
2. The career website MUST also see that she is signed in to that profile. Without this, anyone could claim a stranger's profile.
3. Now the website can issue the credential, and other servers can use it without asking the website again, apart from its status list.
4. Each time it is shown, she approves again.

## Checking a presentation

Do these in order, and stop at the first that fails:

1. **Form.** The document has the members above, known contexts and one proof with `eddsa-jcs-2022`. It is at most 256 KB with at most 10 credentials.
2. **Addressed to you.** `domain` is exactly your origin.
3. **Fresh.** `challenge` is one that you gave to this session and haven't used. Mark it as used now, whatever comes next. `created` is at most 5 minutes away from now, and `expires` hasn't passed.
4. **The holder.** The key in `verificationMethod` is the current root key of `holder`, and the signature is good.
5. **Each credential's issuer.** The key belongs to `issuer.id` as described [above](#issuers-and-their-keys), and the signature is good.
6. **About the holder.** `credentialSubject.id` equals `holder`.
7. **Time.** Now is between `validFrom` and `validUntil`.
8. **Status.** The list is signed by the issuer and still valid, and the bit is `0`.
9. **Trust.** You accept this issuer for this `type`. A credential that the holder issued counts only as their own claim.

A verifier MUST NOT treat a credential as good if step 8 couldn't be finished. It can show it as "Status unknown".

As with [key status](/specs/key-status#who-does-the-asking), the site fetches DID documents and status lists, never the app of the person who looks. The same limits for addresses, time and size apply.

A verifier SHOULD store the result and the time, and delete the presentation. If the result matters later, such as for a role, it checks the status again at least once a day.

## Errors

| Code                   | When                                                     |
| ---------------------- | -------------------------------------------------------- |
| `request_refused`      | The person said no, or had nothing that fits             |
| `request_expired`      | More than 10 minutes passed                              |
| `bad_format`           | A member is missing, unknown or has the wrong form       |
| `bad_signature`        | A signature doesn't fit                                  |
| `wrong_domain`         | It was made for somebody else                            |
| `wrong_challenge`      | The challenge is unknown, used or from another session   |
| `presentation_expired` | It is too old                                            |
| `not_the_root`         | The presentation wasn't signed with the current root key |
| `not_the_holder`       | A credential is about someone else                       |
| `issuer_unknown`       | The issuer's DID can't be resolved                       |
| `issuer_key_invalid`   | The key isn't the issuer's, or not any more              |
| `issuer_not_trusted`   | The verifier doesn't accept this issuer                  |
| `not_yet_valid`        | `validFrom` is in the future                             |
| `credential_expired`   | `validUntil` has passed                                  |
| `credential_revoked`   | The issuer took it back                                  |
| `status_unknown`       | The status list didn't answer or is too old              |

The person asked gets the exact reason. The asker of a refused request learns only `request_refused`, so that it can't find out what somebody has.

## Security

- **Passing it on.** A bot that receives a presentation can't use it elsewhere, since `domain` and `challenge` are signed. It can still tell others what it read.
- **A request in the middle.** A dishonest bot could start a request at a website and hand its challenge to a person. The person sees the real `domain`, and the answer goes only there. It counts only once the person's own browser comes back with the session that the challenge was made for, which the bot's session isn't.
- **A copied credential** can't be presented without the holder's root key.
- **Tracking.** The DID is the same in every presentation, so verifiers can compare. Issuers can see when a site asks for a list, which is why lists are long and are fetched by the site. A dishonest issuer could still give each person a list of their own.
- **`did:web` depends on the domain.** Whoever takes over the domain can issue in its name.
- **Issuing too much power.** Being an issuer isn't a permission on a site. A server that gives roles for credentials decides which issuers count, and SHOULD NOT give moderation powers for one automatically.

## Open questions

- Bots have a key of their own, but can't rely on a root key, which Slyng throws away. So they can issue credentials and ask for them, but can't present any. Is that needed?
- Today's `did:syr` documents call the current root key `#root`. Should 1.4 list each key under its full name, as a `Multikey`, so that other software can check these credentials?
- Should a holder be able to show only some of the claims? That needs another cryptosuite.
- Should presentations with a pairwise ID be possible, so that two verifiers can't compare?
- Should credentials be part of an [account export](/specs/exports)?

## Changes

- **0.1**: first version.
