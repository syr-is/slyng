# @slyng/bot-media

An optional second way for [`@slyng/bot`](../bot) to take part in calls and play video, written in Rust. Your code stays the same. Without this package, `@slyng/bot` does all of it in TypeScript, which is the default.

It is meant for bots that play in many calls at once: encrypting and sending happen outside of JavaScript, so they don't compete with the rest of your bot for time. It is newer than the TypeScript version, so try it before you rely on it.

It isn't on npm. Each [release](https://github.com/syr-is/slyng/releases) has a file for each system:

```sh
npm install https://github.com/syr-is/slyng/releases/download/v1.4.4/slyng-bot-media-1.4.4-linux-x64-gnu.tgz
```

The systems are `darwin-arm64`, `darwin-x64`, `linux-x64-gnu`, `linux-arm64-gnu`, `linux-x64-musl`, `linux-arm64-musl` and `win32-x64`. It has to be the same version as `@slyng/bot`.

```js
const client = new Client({ url, media: "native" });
```

If it can't be loaded, `new Client()` throws a `SlyngError` with the code `native_unavailable`. It never quietly goes back to TypeScript.

A broadcast has to be of the same kind as the calls that show it. `await client.createBroadcast()` makes the right one. `new Broadcast()` always makes one for TypeScript.

ffmpeg has to be installed, as for the TypeScript version. How it works inside is in [DESIGN.md](../../rust/slyng-bot-media/DESIGN.md).

MIT licensed. `THIRD-PARTY-NOTICES.md` in the package has the licenses of what is in it.
