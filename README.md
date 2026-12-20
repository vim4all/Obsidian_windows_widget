# Obsidian Daily Sticker

A Windows desktop port of [`Obsidian_iphone_widget`](https://github.com/vim4all/Obsidian_iphone_widget) — an always-on-top, click-through, transparent widget that mirrors an Obsidian daily note's "Day planner" checklist, plus the same reminder/nag system as the iOS Scriptable version.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/sticker-dark.png">
    <img src="docs/sticker-light.png" width="380" alt="The sticker over the desktop: today's tasks with time blocks and tag colours, an overdue task in red, done tasks struck through and the 7-day habit heatmap">
  </picture>
  <br><sub>Sample day, not real notes.</sub>
</p>

- a transparent overlay sticker showing today's tasks and a 7-day habit-completion heatmap, pinned above every other window,
- the same eight local-notification nags that keep you on track through the day,
- an optional "speed bump" dialog you can trigger with a global hotkey before diving into a distraction.

It reads your Obsidian vault directly off disk — there's no sync service, network call, or account involved.

## Requirements

- Windows 10 or 11.
- [Node.js](https://nodejs.org) 18+ (only needed to run from source or build the .exe — not needed to run a built release).
- An Obsidian vault stored locally, with a daily-notes folder.
- Daily notes named `YYYY-MM-DD.md`, containing a "Day planner" section written as a standard Markdown task list.

## Running from source

```sh
npm install
npm start
```

On first launch you'll be prompted to pick your vault's root folder — the one that directly contains your daily-notes folder (`00_Daily` by default). The overlay then appears pinned to the top-right of your primary monitor.

## Building a standalone .exe

```sh
npm run dist
```

Produces a portable `.exe` under `release/` via `electron-builder` — no installer, just a single file you can run or put in Startup.

## Daily note format

Identical to the iOS version — only the "Day planner" section is parsed:

```md
## Day planner

- [ ] 9:00 - 10:30h Deep work on report #timp #twrk
- [x] Reply to emails #tprsn
- [ ] [[Project X]] planning #tprj
```

| Element | Syntax | Notes |
|---|---|---|
| Completion | `- [ ]` / `- [x]` / `- [X]` | drives strikethrough + task ordering (open tasks first) |
| Time range | leading `` H:MM - H:MM `` or `` H:MM - H:MMh `` | shown as a badge; also drives time-block nudges and overdue highlighting (below) |
| Tags | `#tagname` anywhere in the line | stripped from display text; first tag sets the widget's colored dot |
| Wikilinks | `[[Target]]` or `[[Target\|Alias]]` | rendered as plain text (alias, or link target's last path segment) |

`timp` (important) is the one tag with logic behind it, not just color — every reminder prioritizes `#timp` tasks.

### Overdue tasks

A task with a time range is marked overdue once that range ends and it's still unchecked — the same moment the time-block "ended, still open" nudge fires. Controlled by `overdueTaskStyle` in the config: `"red"` (default, steady highlight), `"flash"` (highlight + pulsing), or `"none"` to disable. Color is `overdueColor`. Untimed tasks are never marked overdue, and a task can't be both overdue and done.

### Habit tracking

With a `habits` list (config, or the task config note below) only those frontmatter keys count. Without one, any YAML frontmatter key whose value is literally `true` or `false` is a habit toggle, except the rest-day key:

```yaml
---
exercised: true
read: false
---
```

The ratio of `true` keys drives the color intensity of that day's cell in the heatmap.

### Task config note (shared vocabulary)

If `taskConfigPath` points at a vault note, its first ```` ```json ```` block — the same one the browser and iOS versions and the vault's own Dataview reports read — overrides `tagColors` (from `domains.*.color`), `dailyFolder`, `headingPattern` (`plannerHeading`), `restDayFrontmatterKey` (`restDayKey`) and `habits`. It's re-read on every refresh; a missing or invalid note just leaves `config.json`'s values in force. With it loaded, a tag that is neither a domain nor `p/<known key>` shows next to its task as `#tag?` (usually a typo), and hovering a task's dot shows the project key it counts toward: explicit `#p/<key>` → else a key's `marker` in the line → else the first domain tag's `defaultKey`. See the browser repo's README for the block's full shape.

### Rest days

Add `day_off: true` to a daily note's frontmatter to mark it a deliberate day off — silences that day's focus reminder, morning kickoff, evening summary, undone-tasks nag, and time-block nudges. Tomorrow's rest-day flag stops the planning nag from treating it as a missing plan. Yesterday/day-before rest days stop the streak-break alert from firing.

## Notifications

Unlike the iOS widget (which only got to run inside an OS-throttled, ~15-30min widget refresh), this app runs continuously, so nags fire on their own schedule via a periodic tick — no dependency on anything else redrawing. State (last-sent timestamps, once-per-day flags) is stored under the app's user-data folder.

Every notification is clickable — it opens the relevant daily note via Obsidian's `obsidian://` URI scheme. This requires `obsidianVaultName` in the config to match your vault's actual name *inside the Obsidian app* (see Configuration below).

| Nag | When |
|---|---|
| Focus reminder | Every `reminderIntervalMinutes` (tightens with more open `#timp` tasks) during `workStartHour`-`workEndHour` on `workDays` |
| Morning kickoff | Once/day, ~`morningKickoffHour`: your top pending task |
| Evening summary | Once/day, ~`eveningSummaryHour`: done/pending recap |
| Planning nag | From `planningNagHour` onward, every `planningNagIntervalMinutes`, until tomorrow's note has ≥1 task |
| Undone-tasks nag | From `undoneNagHour` onward, every `undoneNagIntervalMinutes`, until today's tasks are all checked |
| Time-block nudges | Fires when a task's time range starts, and again if it ends still unchecked |
| Weekly review | Once/week, ~`weeklyReviewHour` on `weeklyReviewDay`: trailing 7-day habit % |
| Streak-break alert | Once/day if yesterday AND the day before both hit 0% habit completion |

The harsher nags (planning, undone-tasks) add a system beep alongside the toast notification, since Windows/Electron doesn't expose a louder per-notification sound the way iOS's Critical Alerts-adjacent "alarm" sound did.

## Distraction guard

Windows has no equivalent of iOS Shortcuts' "App is Opened" automation trigger, so this can't auto-fire before you open a specific app. Instead, press the global hotkey (default `Ctrl+Alt+D`, configurable) any time for a speed-bump dialog. For tighter integration (auto-triggering before specific apps), pair this hotkey with external tooling like Task Scheduler or AutoHotkey — outside this app's scope, same as the iOS version's Setup A/B being pure OS configuration.

The dialog answers based on whether today actually needs attention, rather than saying the same thing regardless:

| Situation | What it says |
|---|---|
| Today has no daily note | Names that as the problem — you haven't decided what today is for |
| A task is past its time block, unchecked | Lists exactly those tasks with their time ranges |
| Neither, but `#timp` tasks are open | "Nothing overdue" plus what's still open — quieter, no warning styling |
| Nothing at all | "You're on track" |

Which conditions count is controlled by `guardOnOverdueTask`, `guardOnMissingDailyNote`, and `guardRespectsRestDay` (a `day_off: true` note silences it, same as every other nag). Unlike [`Obsidian_browser_widget`](https://github.com/vim4all/Obsidian_browser_widget)'s guard — which uses the same two conditions to decide whether to *block* sites — these don't gate whether the dialog appears: you pressed the hotkey deliberately, so it always answers. They decide what it says and how hard it pushes.

## Using the tray icon

Everything besides reading the daily note happens through the system tray icon:

- **Move widget** — temporarily disables click-through so you can drag the sticker; uncheck to lock the new position back in.
- **Show widget** — hide/show without quitting.
- **Open vault folder** / **Edit config...** — quick access to the vault and the config file.
- **Reload** — re-prompts for a vault folder if unset, then re-reads everything.
- **Notifications enabled** — master on/off for all nags.
- **Launch at login** — registers/unregisters with Windows startup.
- **Quit**.

## Configuration reference

All settings live in a JSON file opened via the tray's **Edit config...** — edit and save, changes apply within ~300ms with no restart needed.

| Key | Default | Purpose |
|---|---|---|
| `vaultPath` | *(prompted on first run)* | absolute path to the vault root |
| `dailyFolder` | `"00_Daily"` | subfolder containing `YYYY-MM-DD.md` notes |
| `restDayFrontmatterKey` | `"day_off"` | frontmatter key marking a rest day |
| `obsidianVaultName` | `"RemoteKnowledgeBase"` | vault name as known to the Obsidian app, for tap-to-open links |
| `taskConfigPath` | `"10_SelfDev/Self development/Task_system/Task config.md"` | vault note whose ```` ```json ```` block overrides the vocabulary keys (see Task config note); `""` disables |
| `habits` | `[]` | frontmatter keys the heatmap counts; empty = every true/false key except the rest-day key |
| `tagColors` / `defaultTagColor` | see file | per-tag dot colors; the first tag that has a colour wins |
| `overdueTaskStyle` | `"red"` | how tasks past their own time range are marked: `"none"`, `"red"`, or `"flash"` (red + pulsing) |
| `overdueColor` | `"#ff453a"` | color used for overdue tasks |
| `windowPosition` | `{x: null, y: null}` | sticker position; `null` = default top-right corner |
| `windowOpacity` | `0.9` | card background opacity |
| `notificationsEnabled` | `true` | master toggle for all nags |
| `remindersEnabled` | `true` | focus-reminder toggle |
| `reminderIntervalMinutes` | `30` | base focus-reminder cadence |
| `workStartHour` / `workEndHour` | `9` / `18` | focus-reminder active window |
| `workDays` | Mon-Fri | focus-reminder active days (`0` = Sunday) |
| `morningKickoffHour` | `8` | morning kickoff window start |
| `eveningSummaryHour` | `19` | evening summary window start |
| `catchUpWindowHours` | `2` | tolerance window for once-per-day/week notifications |
| `planningNagHour` / `planningNagIntervalMinutes` | `22` / `10` | planning nag timing |
| `undoneNagHour` / `undoneNagIntervalMinutes` | `22` / `10` | undone-tasks nag timing |
| `timeBlockNudgesEnabled` | `true` | master toggle for time-block nudges |
| `timeBlockCatchUpMinutes` | `20` | tolerance window for time-block nudges |
| `weeklyReviewDay` / `weeklyReviewHour` | Sunday / `20` | weekly review timing |
| `distractionGuardHotkey` | `"CommandOrControl+Alt+D"` | global hotkey for the speed-bump dialog |
| `guardOnOverdueTask` | `true` | treat a task past its time block as needing attention |
| `guardOnMissingDailyNote` | `true` | treat a missing daily note as needing attention |
| `guardRespectsRestDay` | `true` | never warn on a `day_off: true` day |
| `schedulerIntervalSeconds` | `30` | how often the app re-checks notifiers |
| `launchAtLogin` | `false` | Windows startup registration |

## Verifying changes

`src/vault.js` has zero Electron dependencies (pure `fs`/string parsing), so it can be exercised directly:

```sh
node --check src/*.js renderer/*.js   # syntax check everything
node -e 'const v = require("./src/vault.js"); console.log(v.parseTasks("## Day planner\n- [ ] test #timp", { headingPattern: "Day planner" }))'
```

Everything else (`config.js`, `store.js`, `window.js`, `tray.js`, `notifications.js`, `distractionGuard.js`, `main.js`) imports `electron` and only runs inside the Electron app — actual behavior needs `npm start` on Windows.

## Known limitations

- **No per-notification custom sound on Windows.** The harsher nags substitute a system beep; there's no Critical Alerts equivalent.
- **No native "app opened" hook.** The distraction guard is hotkey-triggered, not automatic.
- **Single monitor default position.** The sticker starts pinned to the primary display's top-right corner; drag it wherever you like via "Move widget" and it's remembered per-machine.
