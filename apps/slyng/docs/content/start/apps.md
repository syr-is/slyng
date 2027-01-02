---
title: Get the apps
description: How to install Slyng on Mac, Windows, Linux and iPhone, what to use on Android, and what the apps do that a browser can't.
status: available
since: '1.0'
order: 2
---

You don't have to install anything. Slyng runs in the browser on computers and phones, and the browser is the easiest way to start.

The apps are on the [releases page](https://github.com/syr-is/slyng/releases/latest). None of them is signed by Apple or Microsoft yet, so your system will warn you the first time. Download them only from that page.

| Device  | File                                                                                                                                                                                                                                                                      | Good to know                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| Mac     | [Slyng-macos.dmg](https://github.com/syr-is/slyng/releases/latest/download/Slyng-macos.dmg)                                                                                                                                                                               | Apple silicon and Intel        |
| Windows | [Slyng-windows-x64.exe](https://github.com/syr-is/slyng/releases/latest/download/Slyng-windows-x64.exe)                                                                                                                                                                   | 64-bit                         |
| Linux   | [AppImage](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.AppImage), [deb](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.deb) or [rpm](https://github.com/syr-is/slyng/releases/latest/download/Slyng-linux-x64.rpm) | Calls usually need the browser |
| iPhone  | [Slyng-ios.ipa](https://github.com/syr-is/slyng/releases/latest/download/Slyng-ios.ipa)                                                                                                                                                                                   | Needs a sideloading app        |
| Android | None                                                                                                                                                                                                                                                                      | Use the browser                |

## Mac

1. Open the file and drag Slyng to Applications.
2. Open Slyng. macOS says it can't check the app, so close that message.
3. Go to System Settings, then Privacy & Security, and press **Open Anyway** next to Slyng.
4. Confirm with **Open**. You only do this once for each version you install.

Apple describes the same steps in [its own help page](https://support.apple.com/en-us/102445).

## Windows

Run the file. If SmartScreen stops it, press **More info** and then **Run anyway**.

## Linux

Install the `.deb` or `.rpm`, or make the AppImage executable and run it.

```bash
chmod +x Slyng-linux-x64.AppImage
./Slyng-linux-x64.AppImage
```

The Linux app shows pages with your distribution's WebKitGTK. In most distributions that is built without WebRTC, and then calls don't work in the app. Use Slyng in a browser for calls.

## iPhone and iPad

Slyng isn't in the App Store. You need iOS 15.4 or later and an app that installs other apps, such as [SideStore](https://docs.sidestore.io/docs/installation/prerequisites) or [AltStore Classic](https://faq.altstore.io). From iOS 16 you also have to turn on Developer Mode.

With a free Apple account, Apple allows three such apps at a time, and each has to be refreshed every 7 days.

If that is too much work, open the site in Safari and add it to your Home Screen. Web notifications on an iPhone only work after you do that.

## Android

The releases have an Android package, but it isn't signed, and Android refuses to install unsigned packages. Use the site in your browser.

If you build and sign the app yourself, it can also [notify you while it's closed](/using/messages#in-the-android-app).

## Choose your site

The first time an app opens, it asks which Slyng site to use. Type the address in **Server address** and press **Test & continue**. For a site without HTTPS, start the address with `http://`. The app remembers sites you used before, and **Change server** on the sign-in page brings you back to this screen.

## What the desktop apps add

A push-to-talk key can work while another window is in front. Choose a function key, or a key together with Ctrl or Cmd and Shift. This doesn't work on Linux with Wayland.

## Updates

In a browser you always have the version your site runs. The apps published so far don't update themselves. Download the new version from the releases page and install it over the old one. If your copy can look for updates, it has an **Updates** page in Settings.
