'use strict';

// LcinoCare — safety knowledge base.
// Every cleanable item surfaced by the app is defined here, with its verdict,
// a plain-English explanation, and what happens to the owning app after deletion.
// Nothing outside this list (plus the structural finders: node_modules, large
// files, duplicates) is ever offered for deletion.

const GROUPS = [
  { id: 'browser-caches', label: 'Browser & App Caches', icon: 'globe', color: '#0a84ff' },
  { id: 'leftover-installers', label: 'Leftover Installers', icon: 'package', color: '#bf5af2' },
  { id: 'ai-tools', label: 'AI Tools', icon: 'code', color: '#7a4fe0' },
  { id: 'app-data-bloat', label: 'App Data Bloat', icon: 'layers', color: '#ff9f0a' },
  { id: 'dev-caches', label: 'Developer Caches', icon: 'code', color: '#30d158' },
  { id: 'mail-attachments', label: 'Mail Attachments', icon: 'files', color: '#c46aff' },
  { id: 'logs', label: 'Logs', icon: 'doc', color: '#8e8e93' }
];

// safety: 'safe'   — regenerable data; the owning app rebuilds or re-downloads it.
//         'review' — safe in principle, but the user should glance before deleting
//                    (re-downloading costs time or bandwidth, or it is user data).
//
// Paths may be literal ('~/Library/Logs') or glob patterns ('~/Library/Caches/*-updater').
// processNames are checked before deletion; if any is running the item is blocked
// with a "quit the app first" warning in the UI. A trailing * matches app names
// that carry a year ('Adobe After Effects*').
// perFolder adds the folder's name to the label, for rules that list several.

const ADOBE_VIDEO_APPS = ['Adobe Premiere*', 'Adobe After Effects*', 'Adobe Media Encoder*',
  'Adobe Audition*', 'Adobe Character Animator*', 'Adobe Prelude*'];

// Caches every app built on Electron keeps in its own folder.
const electronCaches = (folder) => ['Cache', 'Code Cache', 'GPUCache'].map((d) => `~/Library/Application Support/${folder}/${d}`);

// VS Code and the AI editors made from it share one folder layout. Extensions,
// settings, chats and unsaved work (User, Backups) are never in the list.
const codeEditor = (id, group, name, folder = name, processNames = [name]) => ({
  id: `${id}-caches`,
  perFolder: true,
  group,
  label: `${name} Caches`,
  safety: 'safe',
  paths: [...electronCaches(folder), ...['CachedData', 'CachedExtensionVSIXs', 'logs'].map((d) => `~/Library/Application Support/${folder}/${d}`)],
  processNames,
  appDisplayName: name === 'VS Code' ? 'Visual Studio Code' : name,
  requiresAppQuit: true,
  whatItIs: `Caches, logs and used extension installers of ${name}.`,
  appImpact: 'Made again when needed. Your settings, extensions, chats and projects stay.'
});

const aiAppCache = (id, name, folder) => ({
  id: `${id}-cache`,
  group: 'ai-tools',
  label: `${name} Download Cache`,
  safety: 'safe',
  paths: [`~/Library/Caches/${folder}`],
  processNames: [name],
  appDisplayName: name,
  requiresAppQuit: true,
  whatItIs: `Files the ${name} app keeps from the internet so it opens faster.`,
  appImpact: 'Downloaded again when the app needs them. Your sign-in and chats stay.'
});

const aiLogs = (id, name, folder) => ({
  id: `${id}-logs`,
  group: 'ai-tools',
  label: `${name} Logs`,
  safety: 'safe',
  paths: [folder],
  processNames: [],
  requiresAppQuit: false,
  whatItIs: `Logs ${name} writes while it works. They are not your chats.`,
  appImpact: `None. ${name} starts new logs.`
});

const RULES = [
  // ── Browser & app caches ────────────────────────────────────────────────
  {
    id: 'chrome-cache',
    group: 'browser-caches',
    label: 'Google Chrome Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Google/Chrome'],
    processNames: ['Google Chrome'],
    appDisplayName: 'Google Chrome',
    requiresAppQuit: true,
    whatItIs: 'Web page cache (images, scripts, site data). A healthy size is 0.5–2 GB; more means it has been growing unchecked.',
    appImpact: 'Chrome keeps working normally. Passwords, history, extensions and bookmarks live elsewhere. Pages load slightly slower for a day while the cache rebuilds.'
  },
  {
    id: 'safari-cache',
    group: 'browser-caches',
    label: 'Safari Cache',
    safety: 'safe',
    // Current Safari keeps its cache in its container, which macOS only shows
    // to apps with Full Disk Access; without it these paths are not offered.
    paths: [
      '~/Library/Containers/com.apple.Safari/Data/Library/Caches/com.apple.Safari',
      '~/Library/Containers/com.apple.Safari/Data/Library/Caches/WebKit',
      '~/Library/Caches/com.apple.Safari'
    ],
    processNames: ['Safari'],
    appDisplayName: 'Safari',
    requiresAppQuit: true,
    whatItIs: 'Web page cache (images, scripts, site data) kept by Safari.',
    appImpact: 'Passwords, history, bookmarks, open tabs and logins live elsewhere and are not touched. Pages load slightly slower until the cache rebuilds.'
  },
  {
    id: 'firefox-cache',
    group: 'browser-caches',
    label: 'Firefox Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Firefox'],
    processNames: ['Firefox'],
    appDisplayName: 'Firefox',
    requiresAppQuit: true,
    whatItIs: 'Web page and startup cache kept by Firefox.',
    appImpact: 'Your Firefox profile (passwords, history, bookmarks, add-ons) lives elsewhere and is not touched. The cache rebuilds as you browse.'
  },
  {
    id: 'edge-cache',
    group: 'browser-caches',
    label: 'Microsoft Edge Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Microsoft Edge'],
    processNames: ['Microsoft Edge'],
    appDisplayName: 'Microsoft Edge',
    requiresAppQuit: true,
    whatItIs: 'Web page cache (images, scripts, site data) kept by Microsoft Edge.',
    appImpact: 'Passwords, history, extensions and favorites live elsewhere and are not touched. The cache rebuilds as you browse.'
  },
  {
    id: 'spotify-cache',
    group: 'browser-caches',
    label: 'Spotify Cache',
    safety: 'safe',
    paths: [
      '~/Library/Caches/com.spotify.client/Data',
      '~/Library/Caches/com.spotify.client/Browser',
      '~/Library/Caches/com.spotify.client/fsCachedData'
    ],
    processNames: ['Spotify'],
    appDisplayName: 'Spotify',
    requiresAppQuit: true,
    whatItIs: 'Songs you streamed, cover art and page data that Spotify keeps to load faster.',
    appImpact: 'Your account and playlists are online and are not touched. Songs stream again when you play them.'
  },
  {
    id: 'spotify-storage',
    group: 'browser-caches',
    label: 'Spotify Stored Music',
    // 'review': songs downloaded for offline listening are in here too.
    safety: 'review',
    paths: [
      '~/Library/Application Support/Spotify/PersistentCache',
      '~/Library/Caches/com.spotify.client/Storage'
    ],
    processNames: ['Spotify'],
    appDisplayName: 'Spotify',
    requiresAppQuit: true,
    whatItIs: 'Streamed songs together with the songs you downloaded for offline listening. Spotify keeps both in one folder.',
    appImpact: 'Playlists stay, but offline songs must be downloaded again. Skip this if you listen without internet.'
  },
  {
    id: 'adobe-media-cache',
    group: 'browser-caches',
    label: 'Adobe Media Cache',
    // 'review': rebuilding previews for a big project can take a while.
    safety: 'review',
    paths: [
      '~/Library/Application Support/Adobe/Common/Media Cache Files',
      '~/Library/Application Support/Adobe/Common/Media Cache',
      '~/Library/Application Support/Adobe/Common/Peak Files'
    ],
    processNames: ADOBE_VIDEO_APPS,
    appDisplayName: 'Adobe video apps',
    requiresAppQuit: true,
    whatItIs: 'Converted audio, waveforms and indexes that Premiere Pro, After Effects, Media Encoder and Audition make for the clips you import.',
    appImpact: 'Projects and original clips are not touched. The apps rebuild these files when you next open a project, so the first opening is slower.'
  },
  {
    id: 'after-effects-disk-cache',
    group: 'browser-caches',
    label: 'After Effects Disk Cache',
    safety: 'review',
    paths: ['~/Library/Caches/Adobe/After Effects/*/Disk Cache*'],
    processNames: ['Adobe After Effects*'],
    appDisplayName: 'Adobe After Effects',
    requiresAppQuit: true,
    whatItIs: 'Preview frames After Effects already rendered, kept so they play back at once.',
    appImpact: 'Projects and footage are not touched. After Effects renders previews again when you play them.'
  },
  {
    id: 'whatsapp-cache',
    group: 'browser-caches',
    label: 'WhatsApp Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/net.whatsapp.WhatsApp'],
    processNames: ['WhatsApp'],
    appDisplayName: 'WhatsApp',
    requiresAppQuit: true,
    whatItIs: 'Temporary media and thumbnail cache of the WhatsApp desktop app.',
    appImpact: 'Chats and received media are stored in a different folder and are not touched.'
  },
  {
    id: 'buzz-cache',
    group: 'browser-caches',
    label: 'Buzz Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Buzz'],
    processNames: ['Buzz'],
    appDisplayName: 'Buzz',
    requiresAppQuit: true,
    whatItIs: 'Temporary cache of the Buzz desktop app.',
    appImpact: 'Buzz rebuilds the cache automatically as you use it.'
  },
  {
    id: 'telegram-cache',
    group: 'browser-caches',
    label: 'Telegram Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/ru.keepcoder.Telegram'],
    processNames: ['Telegram'],
    appDisplayName: 'Telegram',
    requiresAppQuit: true,
    whatItIs: 'Downloaded-media and preview cache of Telegram Desktop.',
    appImpact: 'Chats stay intact; media is re-downloaded on demand from Telegram cloud.'
  },
  {
    id: 'browser-cache-generic',
    group: 'browser-caches',
    label: '1Browser Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/1browser'],
    processNames: ['1browser'],
    appDisplayName: '1browser',
    requiresAppQuit: true,
    whatItIs: 'Temporary browsing cache of the 1browser app.',
    appImpact: 'Rebuilt automatically on next launch.'
  },
  {
    id: 'geoservices-cache',
    group: 'browser-caches',
    label: 'Apple Maps Cache (GeoServices)',
    safety: 'safe',
    paths: ['~/Library/Caches/GeoServices'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Map tiles and place data cached by Apple Maps.',
    appImpact: 'Maps re-downloads tiles the next time you look at them.'
  },

  // ── Leftover installers (matched by glob) ───────────────────────────────
  {
    id: 'updater-leftovers',
    group: 'leftover-installers',
    label: 'App Updater Leftovers',
    safety: 'safe',
    paths: ['~/Library/Caches/*-updater*', '~/Library/Caches/*ShipIt*'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Full installer archives that desktop apps (CreateStudio, AutoClaw, Wispr, ZCode, …) downloaded for past updates and never cleaned up.',
    appImpact: 'None. The installed apps themselves are not touched; they have already been updated.'
  },

  {
    id: 'ios-updates',
    group: 'leftover-installers',
    label: 'iPhone & iPad Updates',
    safety: 'safe',
    paths: ['~/Library/iTunes/iPhone Software Updates', '~/Library/iTunes/iPad Software Updates'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'iOS installers your Mac downloaded to update an iPhone or iPad.',
    appImpact: 'None. Your Mac downloads the newest one again if a device needs it.'
  },

  // ── AI tools ────────────────────────────────────────────────────────────
  // Only what a tool makes for itself. Sign-ins, settings and chat history are
  // left out, also where they share a folder with a cache (~/.codex/sessions,
  // ~/.gemini/tmp).
  {
    id: 'claude-vm-bundles',
    group: 'ai-tools',
    label: 'Claude Desktop VM Bundles',
    // 'review', not 'safe': the folder holds the VM image Claude is using right
    // now (rootfs.img), so it must never go out silently via Quick Clean.
    safety: 'review',
    paths: ['~/Library/Application Support/Claude/vm_bundles'],
    processNames: ['Claude'],
    appDisplayName: 'Claude',
    requiresAppQuit: true,
    whatItIs: 'Linux VM images used by the Claude desktop app for its VM/agent mode, including the one it is using now. Older versions can pile up next to the current one.',
    appImpact: 'Claude re-downloads the VM image the next time it needs it, which can take a while on a slow connection.'
  },
  {
    id: 'claude-electron-caches',
    perFolder: true,
    group: 'ai-tools',
    label: 'Claude Desktop Internal Caches',
    safety: 'safe',
    paths: [
      '~/Library/Application Support/Claude/Cache',
      '~/Library/Application Support/Claude/Code Cache',
      '~/Library/Application Support/Claude/GPUCache'
    ],
    processNames: ['Claude'],
    appDisplayName: 'Claude',
    requiresAppQuit: true,
    whatItIs: 'Internal HTTP/GPU caches of the Claude desktop app (it is built on Electron).',
    appImpact: 'Rebuilt automatically on next launch.'
  },
  codeEditor('cursor', 'ai-tools', 'Cursor'),
  codeEditor('windsurf', 'ai-tools', 'Windsurf'),
  codeEditor('kiro', 'ai-tools', 'Kiro'),
  codeEditor('trae', 'ai-tools', 'Trae'),
  codeEditor('antigravity', 'ai-tools', 'Antigravity'),
  {
    id: 'codex-app-caches',
    perFolder: true,
    group: 'ai-tools',
    label: 'Codex Caches',
    safety: 'safe',
    paths: electronCaches('Codex'),
    processNames: ['Codex'],
    appDisplayName: 'Codex',
    requiresAppQuit: true,
    whatItIs: 'Web and graphics caches of the Codex app.',
    appImpact: 'Made again the next time Codex opens. Your sign-in, settings and chats stay.'
  },
  {
    id: 'lm-studio-caches',
    perFolder: true,
    group: 'ai-tools',
    label: 'LM Studio Caches',
    safety: 'safe',
    paths: electronCaches('LM Studio'),
    processNames: ['LM Studio'],
    appDisplayName: 'LM Studio',
    requiresAppQuit: true,
    whatItIs: 'Web and graphics caches of LM Studio. Its AI models are listed in Developer Cleanup.',
    appImpact: 'Made again the next time LM Studio opens. Your models and chats stay.'
  },
  aiAppCache('chatgpt', 'ChatGPT', 'com.openai.chat'),
  aiAppCache('codex-download', 'Codex', 'com.openai.codex'),
  aiAppCache('gemini', 'Gemini', 'com.google.GeminiMacOS'),
  aiAppCache('claude-download', 'Claude', 'com.anthropic.claudefordesktop'),
  aiLogs('claude-code', 'Claude Code', '~/Library/Caches/claude-cli-nodejs'),
  aiLogs('codex', 'Codex', '~/.codex/log'),
  aiLogs('ollama', 'Ollama', '~/.ollama/logs'),
  aiLogs('lm-studio', 'LM Studio', '~/.lmstudio/server-logs'),

  // ── App data bloat ──────────────────────────────────────────────────────
  codeEditor('vscode', 'app-data-bloat', 'VS Code', 'Code', ['Visual Studio Code', 'Code', 'Electron']),

  // ── Developer caches ────────────────────────────────────────────────────
  {
    id: 'pip-cache',
    group: 'dev-caches',
    tool: 'pip',
    label: 'pip Cache (Python)',
    safety: 'safe',
    paths: ['~/Library/Caches/pip'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Downloaded Python package wheels kept by pip to speed up reinstalls.',
    appImpact: 'Next `pip install` simply downloads again.'
  },
  {
    id: 'pnpm-cache',
    group: 'dev-caches',
    tool: 'pnpm',
    label: 'pnpm Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/pnpm'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Package metadata cache of the pnpm package manager.',
    appImpact: 'Rebuilt as you install packages. (Project folders are not touched.)'
  },
  {
    id: 'homebrew-cache',
    group: 'dev-caches',
    tool: 'Homebrew',
    label: 'Homebrew Download Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Homebrew'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Downloaded bottles/source archives Homebrew kept after installing formulae. Same as running `brew cleanup -s`.',
    appImpact: 'None — installed formulae stay installed.'
  },
  {
    id: 'playwright-browsers',
    group: 'dev-caches',
    tool: 'Playwright',
    label: 'Playwright Browser Binaries',
    safety: 'review',
    paths: ['~/Library/Caches/ms-playwright'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Chromium/Firefox/WebKit binaries for browser automation testing.',
    appImpact: 'If a project needs Playwright again, one command re-downloads them: `npx playwright install`. Skip this if you do browser automation regularly.'
  },
  {
    id: 'node-gyp-cache',
    group: 'dev-caches',
    tool: 'Node.js',
    label: 'node-gyp Headers Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/node-gyp'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Node.js headers downloaded for compiling native modules.',
    appImpact: 'Re-downloaded automatically on the next native-module build.'
  },
  {
    id: 'typescript-cache',
    group: 'dev-caches',
    tool: 'TypeScript',
    label: 'TypeScript Server Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/typescript'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Downloads kept by the TypeScript tooling (e.g. tsserver updates).',
    appImpact: 'Editors fetch them again when needed.'
  },
  {
    id: 'ffmpeg-static-cache',
    group: 'dev-caches',
    tool: 'ffmpeg',
    label: 'ffmpeg-static Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/ffmpeg-static-nodejs'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'ffmpeg binaries downloaded by the ffmpeg-static npm package.',
    appImpact: 'Re-downloaded on the next `npm install` of a project that uses it.'
  },
  {
    id: 'npm-cache',
    group: 'dev-caches',
    tool: 'npm',
    label: 'npm Cache',
    safety: 'safe',
    paths: ['~/.npm/_cacache'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Packages npm downloaded, kept to make the next install faster.',
    appImpact: 'npm downloads a package again when a project needs it.'
  },
  {
    id: 'yarn-cache',
    group: 'dev-caches',
    tool: 'Yarn',
    label: 'Yarn Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/Yarn', '~/.yarn/berry/cache'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Packages Yarn downloaded, kept to make the next install faster.',
    appImpact: 'Yarn downloads a package again when a project needs it.'
  },
  {
    id: 'bun-cache',
    group: 'dev-caches',
    tool: 'Bun',
    label: 'Bun Cache',
    safety: 'safe',
    paths: ['~/.bun/install/cache'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Packages Bun downloaded, kept to make the next install faster.',
    appImpact: 'Bun downloads a package again when a project needs it.'
  },
  {
    id: 'uv-cache',
    group: 'dev-caches',
    tool: 'uv',
    label: 'uv Cache (Python)',
    safety: 'safe',
    paths: ['~/.cache/uv'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Python packages uv downloaded or built.',
    appImpact: 'uv downloads or builds a package again when a project needs it.'
  },
  {
    id: 'electron-cache',
    group: 'dev-caches',
    tool: 'Electron',
    label: 'Electron Downloads',
    safety: 'safe',
    paths: ['~/Library/Caches/electron', '~/Library/Caches/electron-builder'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Electron versions and packaging tools, kept after building desktop apps.',
    appImpact: 'The next build downloads them again.'
  },
  {
    id: 'cocoapods-cache',
    group: 'dev-caches',
    tool: 'CocoaPods',
    label: 'CocoaPods Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/CocoaPods'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Libraries CocoaPods downloaded for iOS and Mac projects.',
    appImpact: 'The next pod install downloads them again.'
  },
  {
    id: 'go-build-cache',
    group: 'dev-caches',
    tool: 'Go',
    label: 'Go Build Cache',
    safety: 'safe',
    paths: ['~/Library/Caches/go-build'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Compiled pieces of Go programs.',
    appImpact: 'The next build takes longer once.'
  },
  {
    id: 'cargo-cache',
    group: 'dev-caches',
    tool: 'Rust',
    label: 'Cargo Downloads',
    safety: 'safe',
    paths: ['~/.cargo/registry/cache', '~/.cargo/registry/src'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Packages Cargo downloaded for Rust projects.',
    appImpact: 'Cargo downloads a package again when a project needs it.'
  },
  {
    id: 'xcode-derived-data',
    group: 'dev-caches',
    tool: 'Xcode',
    label: 'Xcode Derived Data',
    safety: 'review',
    paths: ['~/Library/Developer/Xcode/DerivedData'],
    processNames: ['Xcode'],
    appDisplayName: 'Xcode',
    requiresAppQuit: true,
    whatItIs: 'Build results and indexes of your Xcode projects.',
    appImpact: 'Your projects are not touched. The next build of each one takes longer.'
  },
  {
    id: 'xcode-caches',
    group: 'dev-caches',
    tool: 'Xcode',
    label: 'Xcode Caches',
    safety: 'safe',
    paths: ['~/Library/Caches/com.apple.dt.Xcode', '~/Library/Caches/org.swift.swiftpm', '~/Library/Developer/CoreSimulator/Caches'],
    processNames: ['Xcode', 'Simulator'],
    appDisplayName: 'Xcode',
    requiresAppQuit: true,
    whatItIs: 'Downloads and temporary files of Xcode, Swift packages and simulators.',
    appImpact: 'Xcode makes or downloads them again.'
  },
  {
    id: 'xcode-device-support',
    group: 'dev-caches',
    tool: 'Xcode',
    label: 'Xcode Device Support',
    safety: 'review',
    paths: ['~/Library/Developer/Xcode/* DeviceSupport'],
    processNames: ['Xcode'],
    appDisplayName: 'Xcode',
    requiresAppQuit: true,
    whatItIs: 'Files Xcode copied from each iPhone, iPad or Watch you connected, one set for every system version.',
    appImpact: 'Copied again when you connect that device, which takes a few minutes.'
  },
  {
    id: 'gradle-cache',
    group: 'dev-caches',
    tool: 'Gradle',
    label: 'Gradle Cache',
    safety: 'review',
    paths: ['~/.gradle/caches', '~/.gradle/wrapper/dists'],
    processNames: ['Android Studio*', 'IntelliJ IDEA*'],
    appDisplayName: 'Android Studio or IntelliJ',
    requiresAppQuit: true,
    whatItIs: 'Libraries and Gradle versions downloaded for Android and Java projects.',
    appImpact: 'The next build downloads them again, often several GB.'
  },
  {
    id: 'maven-cache',
    group: 'dev-caches',
    tool: 'Maven',
    label: 'Maven Repository',
    safety: 'review',
    paths: ['~/.m2/repository'],
    processNames: ['IntelliJ IDEA*'],
    appDisplayName: 'IntelliJ',
    requiresAppQuit: true,
    whatItIs: 'Libraries downloaded for Java projects.',
    appImpact: 'Downloaded again by the next build. Libraries you built and installed here yourself must be built again.'
  },
  {
    id: 'test-browsers',
    group: 'dev-caches',
    tool: 'Puppeteer / Cypress',
    label: 'Test Browsers',
    safety: 'review',
    paths: ['~/.cache/puppeteer', '~/Library/Caches/Cypress'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Browsers that Puppeteer and Cypress downloaded for automated tests.',
    appImpact: 'Tests fail until you install them again.'
  },

  // ── Logs ────────────────────────────────────────────────────────────────
  {
    id: 'user-logs',
    group: 'logs',
    label: 'Application Logs',
    safety: 'safe',
    paths: ['~/Library/Logs'],
    processNames: [],
    requiresAppQuit: false,
    whatItIs: 'Diagnostic text logs written by apps. Useful only for debugging; they are rewritten as apps run.',
    appImpact: 'None. Apps create fresh log files as needed.'
  },

  // ── Mail attachments ────────────────────────────────────────────────────
  {
    id: 'mail-downloads',
    group: 'mail-attachments',
    label: 'Mail Downloads',
    safety: 'review',
    paths: ['~/Library/Mail Downloads'],
    processNames: ['Mail'],
    appDisplayName: 'Mail',
    requiresAppQuit: true,
    whatItIs: 'Files Mail saved to disk when you opened or re-downloaded attachments. The originals stay on the mail server.',
    appImpact: 'Mail re-downloads an attachment the next time you open it. Anything you saved elsewhere with "Save As" is not touched.'
  }
];

// Informational rows for the Protected view — never deletable, shown locked.
const PROTECTED = [
  { label: 'macOS System', detail: 'The operating system itself. Deleting anything here breaks the Mac.' },
  { label: 'System Databases (/private/var/db)', detail: 'Security and system databases (Gatekeeper, accounts, etc.).' },
  { label: 'Keychains', detail: 'Your saved passwords and certificates.' },
  { label: 'Preferences', detail: 'Every app\u2019s settings live here.' },
  { label: 'Mail Data', detail: 'Your email, until synced back from the server — risky to remove.' },
  { label: 'App Containers', detail: 'Sandboxed app data that may hold irreplaceable documents and state.' },
  { label: 'Swap Files', detail: 'Virtual memory in use right now. Restarting the Mac resets them safely.' },
  { label: 'Temp Folders (/private/var/folders)', detail: 'Managed by macOS itself; it cleans these automatically.' }
];

module.exports = { GROUPS, RULES, PROTECTED };
