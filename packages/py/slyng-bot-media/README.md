# slyng-bot-media

Lets bots made with [`slyng-bot`](../slyng-bot) take part in calls and play video there. It has nothing to use by itself: with it installed, `await channel.join()` and `client.create_broadcast()` work. Bots that stay out of calls don't need it.

It isn't on PyPI. Each [release](https://github.com/syr-is/slyng/releases) has a wheel for each system, for Python 3.11 and later: macOS 11 or later on Apple silicon and Intel, Linux on x64 and arm64 with glibc 2.28 or later (`manylinux_2_28`) or musl (`musllinux_1_2`), and Windows on x64. Install the one for yours:

```sh
pip install https://github.com/syr-is/slyng/releases/download/v1.4.1/slyng_bot_media-1.4.1-cp311-abi3-manylinux_2_28_x86_64.whl
```

It has to be the same version as `slyng-bot`. [ffmpeg](https://ffmpeg.org) has to be installed as well, for playing anything.

How to use it is in the [guide](https://docs.slyng.gg/bots/python), and how it works inside in [DESIGN.md](../../rust/slyng-bot-media/DESIGN.md).

MIT licensed. `THIRD-PARTY-NOTICES.md` in the package has the licenses of what is in it.
