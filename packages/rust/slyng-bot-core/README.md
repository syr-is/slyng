# slyng-bot-core

What the bot libraries share, whatever language they are for. [@slyng/bot](../../ts/bot) for TypeScript and [slyng-bot](../../py/slyng-bot) for Python both run it as WebAssembly. MIT licensed.

It never opens a connection, looks at a clock or makes up a random number. A library asks it what to do, does that itself, and tells it what came back. Times go in as milliseconds, and randomness as bytes.

| In the core                                                                   | In each language                              |
| ----------------------------------------------------------------------------- | --------------------------------------------- |
| Which calls can be signed, by whom, and for which abilities (`ops`)           | gRPC, timers, randomness                      |
| Signatures, canonical JSON, keys of bots and grants (`signing`, `grants`)     | Classes, caches, events, collectors           |
| When to connect again, resume or give up (`session`)                          | The stream itself                             |
| When to repeat a call, and when without the bot's signature (`retry`)         | Sleeping                                      |
| What an error of the server means, and its words without the token (`errors`) | The classes of errors                         |
| What is wrong with a command, button or form (`builders`), or an address      | Builders, and turning them into messages      |
| Checks of dashboard statements and ID tokens (`statements`)                   | Fetching the keys of a site, and keeping them |
| Limits, permissions, file types, events and abilities (`limits`, `abilities`) | Files with the same, made by `codegen`        |

`wit/core.wit` is what a library sees. Requests cross as the protobuf bytes that are sent, so a signature is about exactly what the site reads.

## Changing it

```sh
rustup target add wasm32-unknown-unknown
pnpm --filter @slyng/bot core:build
```

That builds the WebAssembly and everything that is made from it for both languages. It needs the [Python library's environment](../../py/slyng-bot/README.md#working-on-it), or `SLYNG_PYTHON` with the path of a Python that has `grpcio-tools`. Commit what it changes. `core:check` fails if something is out of date.

## Tests

`conformance/` has cases that the crate and both libraries have to pass: what goes in, and what has to come out. `signing.json`, `statements.json` and `canonical.json` are made with `@slyng/key-trees`, which is what the site checks signatures with. Write them again with `pnpm --filter @slyng/bot exec vitest run test/conformance.test.ts -u`.

`tests/vectors.rs` runs the [published test vectors](../../../apps/slyng/docs/static/vectors/key-trees.json) of the key tree specifications.
