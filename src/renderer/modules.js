'use strict';

/* LcinoCare — module registry for the Smart Shell.
   Every top-level navigation module declares its title, its feature rows (which
   deep-link into the real engines) and whether it can scan. Colors live in
   theme.css: one violet family and one magenta accent for every module. */

(function () {
  // 24x24 glyph paths reused by nav tiles and landing rows.
  const G = {
    smart: '<path d="M4 13h4l2-6 4 11 2-5h4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    cleanup: '<path d="M5 7h14M9 7V4h6v3M7 7l1 13h8l1-13" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    protection: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    performance: '<path d="M13 3L5 14h6l-1 7 8-11h-6z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    applications: '<path d="M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    clutter: '<path d="M4 6h6l2 2h8v11H4z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    spacelens: '<path d="M12 4a8 8 0 100 16 8 8 0 000-16zM12 9a3 3 0 100 6 3 3 0 000-6z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    protected: '<path d="M6 11h12v9H6zM9 11V8a3 3 0 016 0v3" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    login: '<path d="M12 4v9M7 7a7 7 0 1010 0" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    code: '<path d="M8.6 7.4L4 12l4.6 4.6M15.4 7.4L20 12l-4.6 4.6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>',
    film: '<rect x="3.6" y="5.4" width="16.8" height="13.2" rx="2.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M10 9.2v5.6l4.8-2.8z" fill="#fff"/>',
    cloud: '<path d="M7 18h10a4 4 0 000-8 6 6 0 00-11-1 4.5 4.5 0 001 9z" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    tools: '<path d="M12 4l8 4-8 4-8-4zM4 13l8 4 8-4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    activity: '<path d="M5 20V11M12 20V4M19 20v-6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    filetherapy: '<path d="M4 6h16M4 12h11M4 18h6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    rename: '<path d="M5 19l1-4.2L15.6 5.2a1.9 1.9 0 0 1 2.7 0l.5.5a1.9 1.9 0 0 1 0 2.7L9.2 18z" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/><path d="M13 19.4h6" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',
    shrink: '<path d="M19 5l-5.4 5.4M13.6 6v4.4H18M5 19l5.4-5.4M10.4 18v-4.4H6" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    mp3: '<path d="M9.5 17V6.8l8.5-1.6v10.2" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7.3" cy="17" r="2.4" fill="#fff"/><circle cx="15.8" cy="15.4" r="2.4" fill="#fff"/>',
    undo: '<path d="M8.6 5L4.8 8.8l3.8 3.8M5.2 8.8h8.6a5.1 5.1 0 0 1 0 10.2H9.4" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
    move: '<rect x="3.5" y="13.5" width="17" height="6.5" rx="2" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M12 3.5v6.500M9 7.300l3 3 3-3M16.800 16.800h.1" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    trash: '<path d="M5.5 7h13M10 7V5.2A1.2 1.2 0 0 1 11.2 4h1.6A1.2 1.2 0 0 1 14 5.2V7m3.5 0l-.8 11.2a2 2 0 0 1-2 1.8H9.3a2 2 0 0 1-2-1.8L6.5 7" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    files: '<path d="M13.6 3.5H8a2.4 2.4 0 0 0-2.4 2.4v12.2A2.4 2.4 0 0 0 8 20.5h8a2.4 2.4 0 0 0 2.4-2.4V8.3z" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/><path d="M13.6 3.5v4.8h4.8" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/>',
    duplicates: '<rect x="8.5" y="8.5" width="11" height="11" rx="2.6" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M15.5 4.5h-8a3 3 0 0 0-3 3v8" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',
    globe: '<circle cx="12" cy="12" r="8.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M3.8 12h16.4M12 3.6c2.600 2.400 3.700 5.200 3.700 8.400s-1.100 6-3.700 8.400c-2.600-2.400-3.700-5.200-3.700-8.400s1.100-6 3.700-8.400z" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/>',
    mail: '<path d="M4 6h16v12H4zM4.500 7L12 13l7.500-6" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    shield: '<path d="M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6zM9 12l2 2 4-4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>',
    screen: '<rect x="3.500" y="4.500" width="17" height="12" rx="2" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M9 20h6M8 12.500l4.500-4.500M12 13l2.500-2.500" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/>',
    battery: '<rect x="3" y="7.4" width="15.6" height="9.2" rx="2.6" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M21 10.6v2.8M6.6 10.8v2.4M10 10.8v2.4" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
    drive: '<rect x="6.6" y="6.6" width="10.8" height="10.8" rx="2.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M9.6 3.4v3M14.4 3.4v3M9.6 17.6v3M14.4 17.6v3M3.4 9.6h3M3.4 14.4h3M17.6 9.6h3M17.6 14.4h3" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
    hang: '<path d="M7 4h10M7 20h10M8 4c0 4 8 5 8 8s-8 4-8 8M16 4c0 4-8 5-8 8s8 4 8 8" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    network: '<path d="M4 10.200a11.500 11.500 0 0 1 16 0M6.900 13.500a7.300 7.300 0 0 1 10.200 0" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.400" r="1.700" fill="#fff"/>',
    router: '<rect x="3.500" y="12.500" width="17" height="7" rx="2.200" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M7.500 16h.01M11 16h.01M7 12.500V6M17 12.500V6" stroke="#fff" stroke-width="2" stroke-linecap="round"/>',
    guard: '<path d="M12 3.600l7 2.600v5.200c0 4.300-2.900 7.500-7 9-4.100-1.500-7-4.700-7-9V6.200z" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/><path d="M12 8v4" stroke="#fff" stroke-width="1.9" stroke-linecap="round"/><path d="M9.500 9.800a3.600 3.600 0 1 0 5 0" fill="none" stroke="#fff" stroke-width="1.900" stroke-linecap="round"/>',
    heat: '<path d="M14.2 13.6V5.8a2.2 2.2 0 0 0-4.4 0v7.8a4.2 4.2 0 1 0 4.4 0z" fill="none" stroke="#fff" stroke-width="1.9" stroke-linejoin="round"/><circle cx="12" cy="17" r="1.9" fill="#fff"/><path d="M12 9.4V16" stroke="#fff" stroke-width="1.8" stroke-linecap="round"/>',
    fan: '<path d="M12 12c-2.600-2.400-2.800-7.600.6-8.200 3-.4 3.400 4.200-.6 8.200zM12 12c2.400-2.600 7.600-2.800 8.200.6.4 3-4.200 3.400-8.200-.6zM12 12c2.600 2.400 2.800 7.600-.6 8.200-3 .4-3.400-4.200.6-8.200zM12 12c-2.400 2.600-7.600 2.800-8.200-.6-.4-3 4.200-3.400 8.200.6z" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/>',
    timeline: '<path d="M4 4.500v15h16" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/><path d="M7.600 14.600l3.600-4 3 2.600 4.800-6" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>',
    speed: '<circle cx="12" cy="12" r="8.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M12 12l3.4-3.8" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="12" r="1.5" fill="#fff"/>',
    tm: '<circle cx="12" cy="12" r="8.4" fill="none" stroke="#fff" stroke-width="1.9"/><path d="M12 7.4V12l3.2 2.6" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/>'
  };

  const MODULES = [
    {
      id: 'smart',
      title: 'Smart Care',
      tagline: 'Quick maintenance that takes care of the essentials.',
      scan: true,
      scanTo: null, // stays on smart — results replace the landing
      rows: [
        { icon: 'smart', label: 'Quick Scan', sub: null, action: 'scan' },
        { icon: 'performance', label: 'System Tune-up', view: 'performance' },
        { icon: 'protection', label: 'Security Check', view: 'protection' }
      ]
    },
    {
      id: 'cleanup',
      nav: 'Cleanup',
      title: 'Junk Cleanup',
      tagline: 'Clean your system to achieve maximum performance and reclaim more free space.',
      scan: true,
      scanTo: 'cleanup-manager',
      rows: [
        { icon: 'trash', label: 'System Junk', view: 'cleanup-manager' },
        { icon: 'mail', label: 'Email Cleanup', view: 'email-tool' },
        { icon: 'trash', label: 'Trash Bins', view: 'cleanup-manager', pane: 'trash' }
      ]
    },
    {
      id: 'protection',
      title: 'Protection',
      tagline: 'Your Mac stays safe by design — a hard blocklist guards every sensitive zone.',
      scan: false,
      rows: [
        { icon: 'shield', label: 'Security Status', sub: 'XProtect, FileVault, Firewall — the real state', view: 'security-status' },
        { icon: 'shield', label: 'Safety Blocklist', sub: 'System zones that can never be touched', view: 'protected' },
        { icon: 'globe', label: 'Browser Care', sub: 'Caches and extensions of every browser', view: 'browsers-tool' },
        { icon: 'protected', label: 'Privacy Items', sub: 'History, cookies and storage left by browsers', view: 'privacy-tool' },
        { icon: 'trash', label: 'Trash-Only Deletion', sub: 'Nothing is erased without a second confirm', view: 'protected' },
        { icon: 'login', label: 'App Quit Checks', sub: 'Apps quit gracefully before any cleanup', view: 'protected' }
      ]
    },
    {
      id: 'performance',
      title: 'Performance',
      tagline: 'Keep your Mac in top shape with recommended maintenance.',
      scan: true,
      scanTo: 'guard',
      rows: [
        { icon: 'speed', label: 'Speed & Memory', sub: 'Live CPU and memory usage, honest numbers', view: 'speed' },
        { icon: 'battery', label: 'Battery Therapy', sub: 'Battery wear, energy-hungry apps and what blocks sleep', view: 'battery' },
        { icon: 'drive', label: 'SSD Health', sub: 'Wear of the built-in drive, and what writes to it', view: 'ssd' },
        { icon: 'heat', label: 'Heat Check', sub: 'Chip temperature, fan, and what heats your Mac up', view: 'heat' },
        { icon: 'speed', label: 'Maintenance Tasks', sub: 'Real macOS housekeeping: DNS, RAM, Spotlight, Mail', view: 'perf-manager' },
        { icon: 'guard', label: 'Startup Guard', sub: 'Login items and background helpers, and a warning when an app adds itself', view: 'guard' },
        { icon: 'hang', label: 'App Hang Alert', sub: 'Get told when an app stops responding, and close it', view: 'hang' },
        { icon: 'network', label: 'Network Check', sub: 'Finds out why the internet is slow: Wi-Fi, router or line', view: 'network' }
      ]
    },
    {
      id: 'applications',
      title: 'Applications',
      tagline: 'Take control of your applications. Uninstall cleanly or remove old leftovers.',
      scan: true,
      scanTo: 'apps',
      rows: [
        { icon: 'applications', label: 'App Updater', sub: 'Check the update feeds apps publish themselves', view: 'updates-tool' },
        { icon: 'applications', label: 'App Uninstaller', sub: 'Remove apps with all of their leftovers', view: 'apps', pane: 'all' },
        { icon: 'timeline', label: 'Unused Apps', sub: 'Apps you have not opened for 6 months', view: 'apps', pane: 'unused' },
        { icon: 'files', label: 'File Leftovers', sub: 'Cast-off files from apps already deleted', view: 'leftovers-tool' },
        { icon: 'tools', label: 'Plug-ins & Extensions', sub: 'Audio plug-ins, drivers and old editor extensions', view: 'plugins-tool' }
      ]
    },
    {
      id: 'clutter',
      title: 'My Clutter',
      tagline: 'Sort through your files and reduce the mess in just a few clicks.',
      scan: true,
      scanTo: 'files',
      rows: [
        { icon: 'files', label: 'Large & Old Files', sub: 'Files over 10 MB, and the ones you stopped using', view: 'files' },
        { icon: 'duplicates', label: 'Duplicates', sub: 'Identical copies you can safely drop', view: 'duplicates' },
        { icon: 'film', label: 'Creator Cleanup', sub: 'Previews, caches and old auto-saves of video apps', view: 'creator-tool' },
        { icon: 'code', label: 'Developer Cleanup', sub: 'Tool caches, AI models and old node_modules', view: 'developer-tool' },
        { icon: 'drive', label: 'Device Backups', sub: 'iPhone and iPad backups kept on this Mac', view: 'backups-tool' },
        { icon: 'move', label: 'DMG Mover', sub: 'Sends the DMGs you build to another drive', view: 'dmg-tool' }
      ]
    },
    {
      id: 'filetherapy',
      title: 'File Therapy',
      footnote: 'Nothing is overwritten or erased for good, your own folders are left alone, and nothing is uploaded.',
      tagline: 'Turn scattered files into tidy folders. You see every move first, and can undo it any time.',
      scan: true,
      scanTo: 'filetherapy-tool',
      rows: [
        { icon: 'filetherapy', label: 'Organize', sub: 'Sort loose files into folders by type', view: 'filetherapy-tool', pane: 'organize' },
        { icon: 'rename', label: 'Smart Rename', sub: 'Real names for files called “untitled” or IMG_2041', view: 'filetherapy-tool', pane: 'rename' },
        { icon: 'duplicates', label: 'Duplicates', sub: 'Keep one, move extra copies to the Trash', view: 'filetherapy-tool', pane: 'duplicates' },
        { icon: 'shrink', label: 'Shrink Images', sub: 'Smaller files, same size in pixels', view: 'filetherapy-tool', pane: 'shrink' },
        { icon: 'mp3', label: 'Video to MP3', sub: 'Save just the sound of a video', view: 'filetherapy-tool', pane: 'mp3' },
        { icon: 'undo', label: 'History & Undo', sub: 'Put everything back where it was', view: 'filetherapy-tool', pane: 'history' }
      ]
    },
    {
      id: 'spacelens',
      title: 'Space Lens',
      tagline: "Visualize what's taking up the most disk space and clean up your storage quickly.",
      scan: true,
      scanTo: 'bubble',
      rows: [
        { icon: 'clutter', label: 'Visual Storage Map', sub: 'Your home folder as living bubbles', view: 'bubble' },
        { icon: 'files', label: 'Large Folders Overview', sub: 'Where the gigabytes hide', view: 'files' }
      ]
    },
    {
      id: 'cloud',
      title: 'Cloud Cleanup',
      tagline: 'See how much space your cloud folders take on this Mac, and which files take the most.',
      scan: false,
      rows: [], // filled with the cloud folders found on this Mac (renderCloudLanding)
      footnote: 'No sign-in needed: LcinoCare only looks at the folders on this Mac. Google Drive, OneDrive, Dropbox and Box show up here once their app is set up.'
    },
    {
      id: 'tools',
      title: 'My Tools',
      tagline: 'Quick tools for focused tasks — clean up, protect, and maintain your Mac in a few clicks.',
      scan: false
    },
    {
      id: 'activity',
      title: 'My Activity',
      tagline: 'Your Mac health and everything LcinoCare has done for you, in one place.',
      scan: false
    }
  ];

  // My Tools grid — only tools backed by a real engine today.
  const TOOLS = [
    { icon: 'activity', label: 'Checkup Report', desc: 'The state of your Mac on one page: storage, battery, memory, security.', view: 'checkup' },
    { icon: 'battery', label: 'Battery Therapy', desc: 'How worn your battery is, and which apps use the most energy.', view: 'battery' },
    { icon: 'drive', label: 'SSD Health', desc: 'How worn the drive inside your Mac is, and how long it can last.', view: 'ssd' },
    { icon: 'heat', label: 'Heat Check', desc: 'See if your Mac runs hot, and which app is behind it.', view: 'heat' },
    { icon: 'timeline', label: 'Health Timeline', desc: 'Free space, heat and SSD wear over weeks and months.', view: 'timeline' },
    { icon: 'screen', label: 'Screen Cleaning', desc: 'Black screen and quiet keys, so you can wipe both.', action: 'screen' },
    { icon: 'trash', label: 'System Junk', desc: 'Caches, logs and leftovers that clog up storage.', view: 'cleanup-manager' },
    { icon: 'applications', label: 'Uninstaller', desc: 'Correctly remove apps with all related files.', view: 'apps', pane: 'all' },
    { icon: 'timeline', label: 'Unused Apps', desc: 'Apps you have not opened for 6 months.', view: 'apps', pane: 'unused' },
    { icon: 'tools', label: 'Plug-ins & Extensions', desc: 'Find add-ons that no longer work or that nothing uses.', view: 'plugins-tool' },
    { icon: 'duplicates', label: 'Duplicate Finder', desc: 'Remove duplicate files stored in different locations.', view: 'duplicates' },
    { icon: 'files', label: 'Large & Old Files', desc: 'Find big files, and files you have not used for 6 months or more.', view: 'files' },
    { icon: 'drive', label: 'Device Backups', desc: 'See the iPhone and iPad backups on this Mac and remove old ones.', view: 'backups-tool' },
    { icon: 'move', label: 'DMG Mover', desc: 'Moves the DMGs you build to another drive, one folder per project.', view: 'dmg-tool' },
    { icon: 'protected', label: 'Ignore List', desc: 'Files and folders you never want to see in a scan.', view: 'ignore-list' },
    { icon: 'guard', label: 'Startup Guard', desc: 'See and turn off what starts with your Mac, and get told when an app adds itself.', view: 'guard' },
    { icon: 'hang', label: 'App Hang Alert', desc: 'Get told when an app stops responding, and close it by force.', view: 'hang' },
    { icon: 'network', label: 'Network Check', desc: 'Find out why the internet is slow, and test its speed.', view: 'network' },
    { icon: 'mail', label: 'Email Cleanup', desc: 'Remove the copies Mail keeps of attachments you opened.', view: 'email-tool' },
    { icon: 'globe', label: 'Browser Care', desc: 'Caches and extensions of every browser, in one place.', view: 'browsers-tool' },
    { icon: 'trash', label: 'Trash Bins', desc: 'Empty the Trash of this Mac and of every connected drive.', view: 'cleanup-manager', pane: 'trash' },
    { icon: 'tm', label: 'Time Machine Snapshots', desc: 'Review and purge local Time Machine snapshots.', action: 'snapshots' },
    { icon: 'speed', label: 'Maintenance Tasks', desc: 'Flush DNS, free RAM, reindex Spotlight, speed up Mail and more.', view: 'perf-manager' },
    { icon: 'film', label: 'Creator Cleanup', desc: 'Previews, caches and old auto-saves that video apps leave behind.', view: 'creator-tool' },
    { icon: 'code', label: 'Developer Cleanup', desc: 'npm, Xcode and Gradle caches, AI models and old node_modules.', view: 'developer-tool' },
    { icon: 'files', label: 'Downloads', desc: 'Review and clean one-time files piling up in Downloads.', view: 'downloads-tool' },
    { icon: 'protected', label: 'Privacy Items', desc: 'Remove browsing history, cookies and storage traces.', view: 'privacy-tool' },
    { icon: 'clutter', label: 'Similar Images', desc: 'Group near-duplicate photos and keep only the best.', view: 'similar-images' },
    { icon: 'applications', label: 'App Updater', desc: 'See which apps published a new version — honestly.', view: 'updates-tool' },
    { icon: 'protected', label: 'Shredder', desc: 'Overwrite sensitive files beyond recovery — best-effort, honestly labeled.', action: 'shredder' }
  ];

  function glyph(key, size = 18, color = '#fff') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true" style="color:${color}">${(G[key] || G.smart).replace(/#fff/g, color).replace(/stroke="#[0-9a-f]+"/g, `stroke="${color}"`).replace(/fill="#[0-9a-f]+"/g, `fill="${color}"`)}</svg>`;
  }

  // The small 3D tile in lists, and the large 3D shape in a page's top panel.
  const tile = (key, size = 38) => `<span class="tile" style="--s:${size}px">${glyph(key, Math.round(size * 0.53))}</span>`;
  const gem = (key, size) => `<span class="gem" style="--s:${size}px" aria-hidden="true"><i class="gem-shadow"></i><span class="gem-body"><span class="gem-well">${glyph(key, Math.round(size * 0.38))}</span></span></span>`;

  window.LcinoModules = { MODULES, TOOLS, glyph, tile, gem, byId: (id) => MODULES.find((m) => m.id === id) };
})();
