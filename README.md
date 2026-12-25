# LcinoCare — Therapy for Your Mac

A free, open-source, native macOS care app. LcinoCare finds hidden junk,
visualizes storage, uninstalls apps cleanly, and keeps your Mac fast —
privately, honestly, and safe by design.

**Website:** <https://care.lcino.com>

## Highlights

- **Cleanup**: caches, logs and old installers, each explained in plain English
- **Space Lens**: your folders as a bubble map
- **File Therapy**: sort files, smart names, duplicates, smaller images, video to MP3, all with undo
- **Health**: Battery Therapy, SSD Health, Heat Check, Health Timeline and a Checkup Report
- **Startup Guard**: tells you when an app makes itself start with your Mac
- **Applications**: uninstaller, app updates and File Leftovers
- **My Tools**: 23 focused tools, in light or dark

## Safety by design

- **Trash-only deletion** — nothing is erased permanently until you say so, twice
- **Hard blocklist** — Keychains, Mail data, system databases locked inside the delete call
- **App-quit checks** — graceful ⌘Q requests, never `kill -9`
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
