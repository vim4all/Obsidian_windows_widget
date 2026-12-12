// Config: a flat, editable JSON file replacing the `const` blocks at the top
// of the original Scriptable script. Lives in the OS user-data folder (not
// inside the repo) so it survives app updates. Edited either via the tray
// menu's "Edit config..." (opens in the default text editor) or by hand;
// either way it's re-read on change, no restart required.

const fs = require("fs")
const path = require("path")
const { app, dialog } = require("electron")

const DEFAULTS = {
  vaultPath: null, // must contain `dailyFolder`; set on first run via folder picker
  dailyFolder: "00_Daily",
  headingPattern: "Day planner", // matched as `^#+\s*<pattern>`, case-insensitive
  restDayFrontmatterKey: "day_off",
  obsidianVaultName: "RemoteKnowledgeBase", // must match the vault's name inside Obsidian

  // --- Vault task config ---
  // Vault-relative path of a note whose first ```json block holds the task
  // vocabulary shared with the browser/iOS versions and the vault's own
  // reports. When it loads, its domain colours replace tagColors and its
  // dailyFolder / plannerHeading / restDayKey / habits replace the values
  // here (vault.applyVaultTaskConfig). Empty string disables it.
  taskConfigPath: "10_SelfDev/Self development/Task_system/Task config.md",
  // Frontmatter keys the heatmap counts as habits. Empty = every true/false
  // key except restDayFrontmatterKey.
  habits: [],

  tagColors: {
    tstrt: "#af52de",
    twrk: "#0a84ff",
    tprj: "#ff9f0a",
    timp: "#ff453a",
    tprsn: "#30d158",
    tuniv: "#64d2ff",
    tdeep: "#5e5ce6",
    trest: "#00c7be",
  },
  defaultTagColor: "#8e8e93",

  // --- Overdue tasks ---
  // A task counts as overdue once its own time range has ended and it's
  // still unchecked (same condition the time-block "ended, still open"
  // nudge fires on). Style: "none" | "red" | "flash".
  overdueTaskStyle: "red",
  overdueColor: "#ff453a",

  // --- Window ---
  windowPosition: { x: null, y: null }, // null = default top-right corner
  windowOpacity: 0.9,

  // --- Notifications master switch ---
  notificationsEnabled: true,

  // --- Focus reminders ---
  remindersEnabled: true,
  reminderIntervalMinutes: 30,
  workStartHour: 9,
  workEndHour: 18,
  workDays: [1, 2, 3, 4, 5], // 0 = Sunday

  // --- Morning kickoff / evening summary ---
  morningKickoffHour: 8,
  eveningSummaryHour: 19,
  catchUpWindowHours: 2,

  // --- Planning / undone nags ---
  planningNagHour: 22,
  planningNagIntervalMinutes: 10,
  undoneNagHour: 22,
  undoneNagIntervalMinutes: 10,

  // --- Time-block nudges ---
  timeBlockNudgesEnabled: true,
  timeBlockCatchUpMinutes: 20,

  // --- Weekly review ---
  weeklyReviewDay: 0, // Sunday
  weeklyReviewHour: 20,

  // --- Distraction guard ---
  distractionGuardHotkey: "CommandOrControl+Alt+D",
  // What counts as "your day needs attention". Same two conditions as
  // ../obsidian_browser_widget's blockOnOverdueTask / blockOnMissingDailyNote
  // (named guardOn* here because this platform shows a speed bump rather
  // than blocking anything). Unlike the browser version, these don't gate
  // whether the dialog appears — the hotkey is pressed deliberately, so it
  // always answers — they decide what it says and how hard it pushes.
  guardOnOverdueTask: true,
  guardOnMissingDailyNote: true,
  guardRespectsRestDay: true,

  // --- Misc ---
  schedulerIntervalSeconds: 30,
  launchAtLogin: false,
}

function getConfigPath() {
  return path.join(app.getPath("userData"), "config.json")
}

function loadConfig() {
  const configPath = getConfigPath()
  let onDisk = {}
  if (fs.existsSync(configPath)) {
    try {
      onDisk = JSON.parse(fs.readFileSync(configPath, "utf8"))
    } catch (e) {
      // Corrupt config: fall back to defaults rather than crashing the app.
      onDisk = {}
    }
  }
  const merged = deepMerge(DEFAULTS, onDisk)
  saveConfig(merged)
  return merged
}

function deepMerge(base, override) {
  const result = { ...base }
  for (const key of Object.keys(base)) {
    if (
      typeof base[key] === "object" &&
      base[key] !== null &&
      !Array.isArray(base[key]) &&
      typeof override[key] === "object" &&
      override[key] !== null
    ) {
      result[key] = { ...base[key], ...override[key] }
    } else if (Object.prototype.hasOwnProperty.call(override, key)) {
      result[key] = override[key]
    }
  }
  return result
}

function saveConfig(config) {
  fs.mkdirSync(path.dirname(getConfigPath()), { recursive: true })
  fs.writeFileSync(getConfigPath(), JSON.stringify(config, null, 2), "utf8")
}

// Prompts for the vault folder if unset or no longer valid, and keeps
// prompting (rather than crashing) since a bad path just means the widget
// shows "no daily note" until fixed.
async function ensureVaultConfigured(config) {
  const isValid = config.vaultPath && fs.existsSync(path.join(config.vaultPath, config.dailyFolder))
  if (isValid) return config

  const result = await dialog.showOpenDialog({
    title: "Select your Obsidian vault root folder",
    message: `Pick the folder that directly contains "${config.dailyFolder}"`,
    properties: ["openDirectory"],
  })

  if (result.canceled || result.filePaths.length === 0) {
    return config // leave vaultPath unset; widget will show a setup hint
  }

  config.vaultPath = result.filePaths[0]
  saveConfig(config)
  return config
}

// Watches the config file for external edits (e.g. via the tray "Edit
// config..." action) and invokes onChange with the freshly merged config.
// Debounced because some editors emit multiple fs events per save.
function watchConfig(onChange) {
  const configPath = getConfigPath()
  let timer = null
  const watcher = fs.watch(configPath, () => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      onChange(loadConfig())
    }, 300)
  })
  return () => watcher.close()
}

module.exports = {
  DEFAULTS,
  getConfigPath,
  loadConfig,
  saveConfig,
  ensureVaultConfigured,
  watchConfig,
}
