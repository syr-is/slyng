---
title: Calls
description: Join voice channels, call people directly, use your camera and push to talk, share your screen, and check a call's encryption.
status: available
since: '1.0'
order: 5
---

## Start or join a call

In a server, open a voice channel and press **Join voice**. In a direct message or group, press the phone button, **Start call**. If a call is already going on, the button says **Join call**.

You can call somebody directly once they have accepted your messages. Your browser asks for the microphone the first time.

## During a call

The buttons are **Mute**, **Deafen**, **Turn on camera**, **Share screen** and **Disconnect**. Deafen turns off the sound of everybody else for you.

When you share your screen, your browser or system asks which screen or window to show. Sound from the screen is shared when your browser supports it. Phone browsers usually can't share a screen.

::: planned 1.4
The button is called **Share**. Choose the quality and the frame rate, then share your screen or a video file from your computer. The others see and hear the file while it plays, and you can pause it and jump in it. Sharing a file works in Chrome, Edge and other browsers of that family.

When somebody shares something, **Picture and sound** on their picture has the volume and how the picture fits. When a bot plays something, you can also choose the quality, the format, the sound track and the subtitles, if it offers them. Your choices count until you leave the call.
:::

## Push to talk

Open **Settings**, then **Audio**, and turn on push to talk. Choose a key and, if your last words get cut off, raise **Keep listening after you let go**.

In a browser, the key works while Slyng is in front. In the [desktop apps](/start/apps) it can also work while you use another program.

## Fix your sound and picture

In **Settings**, **Audio** has **Test microphone**, the choice of microphone and speakers, and switches for echo cancellation, noise suppression and automatic gain. **Video** shows a preview of your camera.

If you can't join at all, check these points.

- The site must use HTTPS. Browsers don't give a page your microphone otherwise.
- The browser must be able to encrypt calls. If yours can't, Slyng says so. Update it or try another.
- The Linux app can't make calls in most distributions. Use a browser there.
- Some company and school networks block calls. Whether a call gets through also depends on how the [host set up the site](/hosting/calls).

## Encryption

Sound, video and shared screens are always end-to-end encrypted. The people in the call make the keys, and the server passes on data it can't open.

Press **Encrypted** in the call to see a code. If everybody reads out the same code, nobody is listening in between. The code changes whenever somebody joins or leaves.

The host can still see who is in a call, when, and who is speaking. A bot in a call is a participant like any other, so it can hear and see what you share.

The [call keys specification](/specs/call-keys) has the details.

## Recording

Slyng has no recording, and neither the host nor a moderator can turn one on. As with any call, a person who takes part can still record it with another program.
