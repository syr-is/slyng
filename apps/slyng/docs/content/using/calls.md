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

The buttons are **Mute**, **Deafen**, **Turn on camera**, **Share** and **Disconnect**. Deafen turns off the sound of everybody else for you.

Under **Share**, choose the quality and the frame rate, then share your screen or a video file from your computer. For a screen, your browser or system asks which screen or window to show. Sound from the screen is shared when your browser supports it. Phone browsers usually can't share a screen.

In a server you need the permission [Speak](/using/roles) for the microphone, the camera and sharing a screen. Without it you can listen. If a role changes during a call, it counts at once.

Moderators with the permission Mute Members or Deafen Members can open the menu next to a person in a call. They can't do this to people whose highest role is at or above theirs.

- **Mute for everyone** turns off the person's microphone and the sound of a shared screen. Their picture stays.
- **Deafen** cuts them off from the sound and the picture of everyone else. They can still be heard.

Both count for every call of the server until a moderator ends them, also after joining again or coming back to the server. Everyone in the call can see it, and the person is told. It is LiveKit, the server that passes calls on, that holds people to it, not the app.

Somebody who shares a screen with sound has to share it again after a moderator ends the mute.

The others see and hear a shared file while it plays, and you can pause it and jump in it. Sharing a file works in Chrome, Edge and other browsers of that family.

When somebody shares something, **Picture and sound** on their picture has the volume and how the picture fits. When a bot plays something, you can also choose the quality, the format, the sound track and the subtitles, if it offers them. Your choices count until you leave the call.

The arrows in the corner of a picture make it larger, and press them again for full screen. On a phone they go straight to full screen. There, a tap shows or hides the buttons, and the one at the top left turns the picture sideways if your phone is locked upright.

Some bots also offer buttons on the picture, to pause, to jump back or forward, or for the next video. Move the mouse over the picture, or tap it on a phone. They count for everyone in the call, as you all watch the same moment. The bot decides who may use them, so if nothing happens, it may not let you.

## Rewind a live stream

You can go back in a live stream that a bot shows, for example if you were away for a moment. Move the mouse over the picture, or tap it on a phone. The round arrow goes back 10 seconds, the bar goes to any point, and **Live** brings you back to the present. Only you go back. The others, and the bot, don't notice.

- You can go back to when you started to watch, and five minutes at most. Under **Settings**, **Video**, **Rewind live streams** makes that two or ten minutes, or turns it off. A bot can allow less.
- While you watch, your app keeps these minutes in memory, never on your disk. They are gone when the stream ends or you leave the call. A usual stream takes about 20 MB a minute. At 250 MB, or 80 MB on a phone, the oldest part goes first, and the bar gets shorter.
- It works in Chrome, Edge and other browsers of that family, and in Safari and the Mac and iPhone apps where the system is new enough. Elsewhere the control isn't there.

Films and playlists are not live, and everyone in the call sees the same moment of them. To jump in those, use the buttons on the picture if the bot offers them, or a command of the bot.

When you share your screen, others can't go back in it unless you turn on **Let viewers rewind your screen** before you start. A shared video file can't be rewound by viewers.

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

The keys are made to hold up against quantum computers as well, so that nobody can record a call today and open it later. That only works if everyone has them. Apps and bots from before 1.4 can't join calls anymore and have to update. In a browser, reload the page.

## Recording

Slyng has no recording, and neither the host nor a moderator can turn one on. As with any call, a person who takes part can still record it with another program.
