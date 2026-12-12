# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

An Electron desktop app for Windows that is a from-scratch port of [`../iphone_obsidian/ObsidianDailyWidget.js`](../iphone_obsidian/ObsidianDailyWidget.js) (a Scriptable/iOS widget script). It reads today's Obsidian daily note's "Day planner" checklist and renders it as a transparent, click-through, always-on-top overlay ("sticker") pinned above every other window — a compact card that auto-sizes to its content, showing the task list, overdue highlighting, and a 7-day habit-completion heatmap (plain colored squares, no labels) — plus the same eight local-notification nags from the iOS version.

The two repos are meant to be read side by side when porting new behavior: the iOS script is the source of truth for *what* each feature does, this repo is the Windows-native *how*. Prefer 1:1 behavioral parity over "improving" the logic — deviations exist only where the iOS platform gave a capability Windows doesn't have (Keychain-durable storage, Shortcuts automation triggers) or vice versa (this app is a persistent process, not a throttled widget refresh). See "Conventions to preserve" below for the specific deviations that are intentional.

## Commands

There is no lint or test-runner config.

```sh
npm install          # first-time setup
npm start             # run the app (electron .) — Windows only, see below
npm run dist          # build a portable .exe via electron-builder, output to release/
```

`src/vault.js` has zero Electron dependencies (pure `fs` + string parsing, mirroring the iOS script's FileManager-based logic 1:1), so it's the one module that can actually be exercised outside Electron:

```sh
node --check src/*.js renderer/*.js   # syntax-check everything
node -e 'const v = require("./src/vault.js"); console.log(v.parseTasks("## Day planner\n- [ ] test #timp", { headingPattern: "Day planner" }))'
```

Everything else (`config.js`, `store.js`, `window.js`, `tray.js`, `notifications.js`, `distractionGuard.js`, `main.js`) imports `electron` and only runs inside the Electron app. Transparent/click-through windows, native toast notifications, `setLoginItemSettings`, and global hotkeys are all Windows-specific behavior — none of it can be exercised headless or from WSL/Linux; verifying a change to those files means running `npm start` on real Windows.

## Architecture

### Process split
Standard Electron main/renderer split. All logic (vault reading, notifications, config, tray, window management) lives in the main process under `src/`; the renderer (`renderer/`) is a dumb view that receives a single `widget:data` IPC payload and redraws the task list + heatmap from scratch. `renderer/preload.js` is the only bridge (`contextIsolation: true`, no `nodeIntegration`) — it exposes `window.widget.onData()`, `window.widget.onMoveMode()`, and `window.widget.reportSize()`, nothing else.

### `src/vault.js` — daily note parsing
Direct port of the iOS script's `parseTasks`/`parseFrontmatter`/`wikiLinkToText`/`habitCompletion`/`isRestDay`/`buildWeekHabitData`/`obsidianNoteURL`. Takes a `config` object as an explicit parameter everywhere instead of reading module-level `const`s (see `src/config.js` below) — when porting a new function from the iOS script, follow that pattern rather than hardcoding values. `dateForOffset(offsetDays)` keeps the original's sign convention: positive offset = past, so "tomorrow" is `dateForOffset(-1)`. Don't "fix" this to be more intuitive; `tomorrowPlanStatus` and the streak-break/weekly-review callers all depend on it matching the iOS source exactly.

`isTaskOverdue(task, now)` is one function here with no iOS equivalent — it's the display-side reuse of the same `parseTimeRange` condition `maybeSendTimeBlockNudges` in `src/notifications.js` already used for its "block ended, still open" nudge, just re-derived for the renderer instead of triggering a notification. `main.js` calls it per-task when building the IPC payload (`tasks.map(t => ({ ...t, overdue: vault.isTaskOverdue(t) }))`); the renderer only reads the resulting `overdue` boolean plus `config.overdueTaskStyle`/`overdueColor` — it does no time math itself. If you add another "derived from wall-clock time" task property, follow this same split (computed in main/vault, not in the renderer) so the renderer stays a dumb view.

**Vault task config.** `withVaultTaskConfig(config)` reads `config.taskConfigPath` (vault-relative) and overlays the note's first ```json block via the pure `parseTaskConfigNote`/`applyVaultTaskConfig` — domain colours replace `tagColors`; `dailyFolder`, `plannerHeading`, `restDayKey`, `habits` replace their config.json values; the parsed note rides along as `config.vaultTaskConfig`. It never throws. `main.js` calls it through `effectiveConfig()` on every render, tick and guard hotkey press; `cfg` itself stays the raw config.json value (the tray and `saveConfig` must never persist the overlay). `resolveKeys(raw, vaultCfg)` and `unknownTags(tags, vaultCfg)` are pure and identical to `../obsidian_browser_widget/src/vault.js` (and the vault's own Dataview `keysOf()`): explicit `#p/<key>` → first key whose `marker` is in the line → first domain tag's `defaultKey` → none. `parseTasks` now keeps `raw` (the unstripped line body) for that. `habitCompletion(frontmatter, config)` counts only `config.habits` when non-empty, else every true/false key except the rest-day key. The renderer colours the dot from the first tag that has a colour (`pickTagColor`) and shows unknown tags as `#tag?`. This repo has no quick-capture; that lives in the browser and iOS versions.

### `src/config.js` — the `const` blocks, made runtime-editable
The iOS script hardcoded ~30 tunables as top-of-file `const`s grouped by feature. Here they're one JSON file (`config.js`'s `DEFAULTS`) persisted to `app.getPath("userData")/config.json`, editable via the tray's "Edit config..." (opens in the OS default editor) and hot-reloaded via `fs.watch` with a 300ms debounce (`watchConfig`) — no restart needed. `loadConfig()` deep-merges the on-disk file over `DEFAULTS` so adding a new default key here doesn't require users to delete their config, but it also means an existing user's on-disk `config.json` won't pick up a changed *default* automatically (e.g. bumping `schedulerIntervalSeconds`'s default) — only new keys get merged in; changed defaults for existing keys need the user to edit or delete their file. `ensureVaultConfigured()` is the first-run vault-folder picker (`dialog.showOpenDialog`), and it's re-checked (not just checked once) — if `vaultPath` becomes invalid, the widget just shows a "pick a vault" hint rather than crashing.

### `src/store.js` — Keychain equivalent, deliberately simpler
The iOS script used `Keychain` (not `FileManager`) for nag rate-limit state specifically because Scriptable widget storage could be briefly unreadable — Keychain was chosen for durability. This app is a normal persistent process with unrestricted disk access, so a plain JSON file under `userData` is sufficient; there's no analogous "briefly unreadable" failure mode to design around here. Same `get`/`set`/`getTimestamp`/`setTimestamp`/`dateEquals`/`setDate` shape as the original's Keychain helpers, so `src/notifications.js` reads almost line-for-line like the iOS `notifiers`.

### `src/notifications.js` — the eight nags
Ported with the exact same hour windows, per-notifier rate limits, and `catchUpWindowHours` tolerance as the iOS version, **and this still matters here**: even though this app isn't subject to iOS's widget-refresh throttling, the machine can still sleep through an exact-hour check, so the tolerance window stays. `runNotifiers()` preserves the original's one-try/catch-per-notifier structure — a throw from any single notifier must never skip the rest for that tick. When adding a new notifier, follow that pattern, not a shared try/catch around the whole loop.

Two deliberate deviations from the iOS version, both platform-forced:
- **No custom notification sound.** iOS's harsher nags (planning, undone-tasks) used an `"alarm"` sound; Electron's `Notification` API doesn't expose per-notification custom sounds on Windows. `sendNotification(..., { urgent: true })` substitutes `shell.beep()` alongside the toast. Don't try to route real audio files through this — Electron has no supported API for it on Windows.
- **`urgency: "critical"`** is set on urgent notifications but is a Linux-only Electron option; it's there so this doesn't silently regress if the app is ever run on Linux, not because it does anything on Windows today.

### `src/window.js` + `renderer/` — the sticker itself
`createOverlayWindow` makes a `frame: false, transparent: true, alwaysOnTop: true, skipTaskbar: true` `BrowserWindow` and calls `setIgnoreMouseEvents(true, { forward: true })` — that's the click-through "sticker" behavior; clicks pass through to whatever window is underneath.

**Always-on-top level matters.** `win.setAlwaysOnTop(true)` uses Electron's default level deliberately — an earlier version passed the `"screen-saver"` level (Electron's most aggressive tier), which on Windows repeatedly re-asserts the window above the taskbar/Start menu at the OS level and caused system-wide sluggishness. Don't reintroduce `"screen-saver"` or another elevated level here without a specific reason; plain `true` is sufficient to stay above normal windows.

**Sizing is width-fixed, height-dynamic.** Width (`WIDTH` in `window.js`, currently 240) never changes after creation and the CSS `.card { width: 100% }` fills whatever that is — this keeps the window's x/left edge stable, which matters since the default position anchors to the screen's right edge. Height has no fixed value at all: the renderer observes its own `#card` element with a `ResizeObserver`, and on every actual size change sends `{width, height}` to the main process via `window.widget.reportSize()` → `ipcMain.on("widget:size", ...)` → `resizeToContent(win, height)`, which calls `win.setContentSize()`. Both sides guard against re-reporting/re-applying a height that hasn't actually changed (`lastReportedHeight` in `renderer.js`, the `clamped === currentHeight` check in `resizeToContent`) — this is deliberate, not defensive-programming filler: an earlier bug class here was a resize→layout→ResizeObserver→resize feedback loop that read as the whole system freezing. If you touch this path, keep both guards.

`setMoveMode(win, enabled)` is the only way click-through toggles: the tray's "Move widget" checkbox flips `ignoreMouseEvents` off so the CSS `-webkit-app-region: drag` handle (`renderer/style.css`'s `.move-handle`, only visible via the `body.move-mode` class) becomes draggable, and `src/tray.js` captures `win.getBounds()` back into `config.windowPosition` the moment the checkbox is unchecked. There's no drag handling in the renderer beyond that CSS property — don't add mouse-event JS for dragging, the OS-level app-region drag is what Electron expects here.

The renderer (`renderer/renderer.js`) is intentionally dumb: it holds no state of its own beyond what's in the DOM (plus the two small `lastReportedHeight`/tray-checkbox-adjacent caches noted above), and fully re-renders the task list and heatmap from scratch on every `widget:data` push rather than diffing. Given the payload is a handful of tasks plus 7 heatmap squares, this is not a performance concern — don't add a virtual-DOM layer or incremental patching here. The heatmap is deliberately squares-only (no "Last 7 Days" title, no weekday-letter labels, no divider) — both were cut for taking up vertical space the color alone doesn't need; don't re-add them without being asked.

### `src/tray.js` — the entire settings surface
Since the sticker has no chrome, every user-facing control (move, show/hide, notifications on/off, launch-at-login, vault/config shortcuts, quit) lives in the tray context menu. The menu is rebuilt from scratch (`rebuild()`) on every state change rather than mutating individual `MenuItem`s in place — Electron's tray checkboxes don't reliably reflect state changes made outside their own click handler otherwise (e.g. config hot-reloaded from an external edit, or window visibility changing on its own at startup — see the `win.on("show"/"hide", rebuild)` listeners). If you add a new toggle here, follow `persistAndNotify()`'s pattern (mutate config → `config.saveConfig()` → `onConfigChange()` → `rebuild()`) rather than mutating `cfg` directly.

### `src/distractionGuard.js` — the one feature that couldn't port 1:1
The iOS version's Setup B wired `runDistractionGuard()` to a Shortcuts "App is Opened" automation — a true pre-launch interception. Windows/Electron has no equivalent OS-level hook available to a userspace app, so this is instead bound to a global hotkey (`config.distractionGuardHotkey`, `globalShortcut.register`) that shows the dialog on demand rather than automatically. Don't try to fake app-launch interception by polling running processes — that's a legitimately different feature (would need `Get-Process` polling or a Task Scheduler event trigger) and is explicitly out of scope; the README documents pairing the hotkey with external tooling instead.

`evaluateGuard(config, noteExists, tasks, isRestDayToday, now)` mirrors the function of the same name in [`../obsidian_browser_widget/src/distractionGuard.js`](../obsidian_browser_widget/src/distractionGuard.js) and [`../obsidian_iphone_widget/ObsidianDailyWidget.js`](../obsidian_iphone_widget/ObsidianDailyWidget.js) — same two conditions, same rest-day escape, same returned shape. Keep the three in sync when changing what counts as "needs attention". It's deliberately pure (no `electron`, no disk, injectable `now`), so it's the one thing in this file testable without launching the app.

**The gate applies to the message, not to whether the dialog opens** — and that's the deliberate difference from the browser version, where the same conditions decide whether to block a site. Here the hotkey is pressed on purpose, so staying silent when nothing is overdue would read as a broken hotkey; instead the dialog always answers, and drops to `type: "question"` with a "you're on track" message when there's nothing wrong. Don't "fix" this into an early return.

An unreadable vault is handled separately from a missing note (`vaultReadable`), rather than falling through to the missing-note branch — otherwise a bad `vaultPath` would scold the user for not planning their day.

### `src/main.js` — orchestration
Two independent refresh paths, both calling the same `refresh()`:
1. **chokidar watcher** on `<vaultPath>/<dailyFolder>` (non-recursive, `depth: 0`) — fires on any file change in that folder for near-instant updates when editing in Obsidian.
2. **`setInterval` scheduler** (`config.schedulerIntervalSeconds`, default 30s) — also calls `runNotifiers()`, since nags (and overdue-task highlighting) depend on wall-clock time passing, not file edits.

Both are torn down and rebuilt (`setupWatcher()`, `setupScheduler()`) whenever config changes (hot-reload, tray edits, or `vaultPath` being set for the first time via the "Reload" tray item) — don't assume `cfg` is stable for the process lifetime. `app.requestSingleInstanceLock()` guards against a second tray icon / duplicate global-hotkey-registration if the app is launched twice (e.g. once from Startup, once manually). `window-all-closed` is deliberately `preventDefault()`-ed since this is a tray-resident app with an intentionally invisible/frameless main window — only the tray's "Quit" should end the process. The `ipcMain.on("widget:size", ...)` listener (registered once, outside `app.whenReady()`) is the main-process half of the dynamic-resize handshake described in the `window.js` section above.

## Conventions to preserve when editing

- Every function that needs a tunable value takes `config` as an explicit parameter — never reintroduce module-level `const` tunables the way the iOS script had them; the whole point of `src/config.js` is that these are user-editable without touching code.
- `store.js` keys should stay short/flat (`"lastFocusReminder"`, `"blockStart.<hash>"`, etc.) — no need for the iOS version's `obsidianWidget.` Keychain-namespace prefix, since this app owns its entire `userData` directory rather than sharing an OS-wide Keychain namespace with other Scriptable scripts.
- Keep `runNotifiers()`'s per-notifier `try/catch` structure — see `src/notifications.js` section above.
- Any IPC payload field the renderer needs to react to at runtime (opacity, overdue color, etc.) gets applied via a CSS custom property set from `render(data)` in `renderer.js`, not hardcoded in `style.css` — see `--card-alpha` and `--overdue-color` for the pattern.
- When porting a new feature from the iOS script, port the *behavior* (hour windows, rate limits, rest-day interactions) exactly, and only diverge where a platform capability genuinely differs — and document the divergence inline the way the deviations above are documented, so future edits don't "fix" an intentional difference back into a bug.
