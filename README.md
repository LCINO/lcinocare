# LcinoCare — Therapy for Your Mac

A free, open-source, native macOS care app. LcinoCare finds hidden junk,
visualizes storage, uninstalls apps cleanly, and keeps your Mac fast —
privately, honestly, and safe by design.

**Website:** <https://care.lcino.com>

## Highlights

- **Cleanup**: caches, logs, old installers and AI tool leftovers, each explained in plain English
- **Large & Old Files**: big files, and the ones you have not used for 6 months or more
- **Device Backups**: iPhone and iPad backups by name and date, older ones apart
- **Bengali**: use the app in Bengali or English, and switch at any time in the sidebar
- **DMG Mover**: DMGs you build move to another drive by themselves, one folder per project
- **Ignore List**: things you never want to see in a scan
- **Space Lens**: your folders as a bubble map; open a folder to see what fills it
- **File Therapy**: sort files, smart names, duplicates, smaller images, video to MP3, all with undo
- **Health**: Battery Therapy, SSD Health, Heat Check, Health Timeline and a Checkup Report
- **Startup Guard**: what starts with your Mac, with a switch, and a warning when an app adds itself
- **Applications**: uninstaller, apps not used for 6 months, app updates one by one or all together, File Leftovers, and Plug-ins & Extensions
- **Browser Care**: caches and extensions of every browser in one place
- **Email Cleanup**: copies of attachments you opened in Mail; your emails are never touched
- **Menu bar**: battery, temperature, Wi-Fi safety and connected devices at a glance
- **Screen Cleaning**: a black screen and quiet keys while you wipe your Mac
- **Morning Report**: a daily check at the time you pick, with one notification when junk or installer files have piled up or something needs a look. Nothing is cleaned without you
- **App Hang Alert**: a notification when an app stops responding, and a button to force it to quit
- **Network Check**: finds where a slow connection gets stuck (Wi-Fi, router, internet line or DNS), and tests the speed when you ask
- **My Tools**: 30 focused tools, in light or dark

## Safety by design

- **Trash-only deletion** — nothing is erased permanently until you say so, twice
- **Hard blocklist** — Keychains, Mail data, system databases locked inside the delete call
- **App-quit checks** — graceful ⌘Q requests before cleaning. Force Quit exists only in App Hang Alert, for an app that is stuck, after you confirm
- **Zero telemetry** — no account, no analytics, no servers

## Requirements

macOS 13+ · Apple Silicon (M1 or later) · 130 MB

## Install

Download the latest `LcinoCare-arm64.dmg` from
[Releases](https://github.com/LCINO/lcinocare/releases/latest), open it, and
drag LcinoCare to Applications.

The app is not notarized by Apple yet, so macOS stops it the first time:

- **macOS 15 or later**: System Settings → Privacy & Security → **Open Anyway**
- **macOS 13 and 14**: right-click the app and choose **Open**

## Development

```bash
npm install
npm start        # run the app
npm run scan     # CLI scan check
npm run dist     # build the .dmg (electron-builder, arm64)
```

## License

[MIT](LICENSE) © LCINO
