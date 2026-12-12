// Entry point: wires window + tray + config + notifications + file watching
// together. Unlike the Scriptable version — which only ever ran inside a
// widget-refresh callback or a one-shot Shortcuts invocation — this is a
// normal persistent process, so "refresh" is just "re-read the vault and
// push new data to the renderer," triggered by both a file watcher (fast
// path, edits reflected in ~1s) and a periodic tick (which also drives the
// notifiers, since those depend on wall-clock time passing, not file edits).

const path = require("path")
const { app, ipcMain } = require("electron")
const chokidar = require("chokidar")

const config = require("./config")
const vault = require("./vault")
const { createOverlayWindow, resizeToContent } = require("./window")
const { createTray } = require("./tray")
const { runNotifiers } = require("./notifications")
const { registerDistractionGuard, unregisterDistractionGuard } = require("./distractionGuard")

// Only one instance should hold the vault watcher / global hotkey / tray icon.
const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
}

let win = null
let trayHandle = null
let cfg = null
let watcher = null
let schedulerTimer = null

// config.json overlaid with the vault's task config note (colours, habits,
// heading…). Re-read on every render/tick — one small file — so edits in the
// vault show up without restarting; falls back to config.json on any failure.
function effectiveConfig() {
  return vault.withVaultTaskConfig(cfg)
}

function buildRenderData() {
  if (!cfg.vaultPath) {
    return { vaultConfigured: false, tasks: [], week: [], windowOpacity: cfg.windowOpacity }
  }
  const ecfg = effectiveConfig()

  let tasks = []
  let isRestDayToday = false
  let error = null

  try {
    const note = vault.readNote(ecfg, vault.todayId())
    if (note === null) {
      error = "No daily note for today."
    } else {
      tasks = vault.parseTasks(note, ecfg).map((t) => ({
        ...t,
        overdue: vault.isTaskOverdue(t),
        keys: vault.resolveKeys(t.raw, ecfg.vaultTaskConfig),
        unknownTags: vault.unknownTags(t.tags, ecfg.vaultTaskConfig),
      }))
      isRestDayToday = vault.isRestDay(vault.parseFrontmatter(note), ecfg)
    }
  } catch (e) {
    error = String(e.message || e)
  }

  // Just the completion ratio per day for the heatmap squares — no weekday
  // label needed anymore, so weekdayInitial isn't computed here.
  let week = []
  try {
    week = vault.buildWeekHabitData(ecfg).map((d) => ({ completion: d.completion }))
  } catch (e) {
    week = []
  }

  return {
    vaultConfigured: true,
    error,
    tasks,
    isRestDayToday,
    week,
    tagColors: ecfg.tagColors,
    defaultTagColor: cfg.defaultTagColor,
    windowOpacity: cfg.windowOpacity,
    overdueTaskStyle: cfg.overdueTaskStyle,
    overdueColor: cfg.overdueColor,
  }
}

function refresh() {
  if (!win || win.isDestroyed()) return
  const data = buildRenderData()
  win.webContents.send("widget:data", data)
  return data
}

async function tick() {
  const data = refresh()
  if (!data || !data.vaultConfigured) return
  try {
    await runNotifiers(effectiveConfig(), data.tasks, data.isRestDayToday)
  } catch (e) {
    // runNotifiers already isolates its own notifiers; this is a last resort.
  }
}

function setupWatcher() {
  if (watcher) {
    watcher.close()
    watcher = null
  }
  if (!cfg.vaultPath) return
  const dailyDir = path.join(cfg.vaultPath, cfg.dailyFolder)
  watcher = chokidar.watch(dailyDir, {
    ignoreInitial: true,
    depth: 0,
    awaitWriteFinish: { stabilityThreshold: 200, pollInterval: 50 },
  })
  watcher.on("all", () => refresh())
}

function setupScheduler() {
  if (schedulerTimer) clearInterval(schedulerTimer)
  schedulerTimer = setInterval(tick, cfg.schedulerIntervalSeconds * 1000)
}

async function onConfigChanged(newConfig) {
  cfg = newConfig
  setupWatcher()
  setupScheduler()
  registerDistractionGuard(() => effectiveConfig())
  refresh()
}

// The renderer measures its own content (ResizeObserver on the card) and
// reports it here, since only the main process can resize a BrowserWindow.
// Width is intentionally never touched (see resizeToContent in window.js).
ipcMain.on("widget:size", (_event, size) => {
  if (win) resizeToContent(win, size.height)
})

app.whenReady().then(async () => {
  cfg = config.loadConfig()
  cfg = await config.ensureVaultConfigured(cfg)

  win = createOverlayWindow(cfg)
  win.webContents.once("did-finish-load", () => refresh())

  trayHandle = createTray({
    win,
    initialConfig: cfg,
    onReload: async () => {
      if (!cfg.vaultPath) {
        cfg = await config.ensureVaultConfigured(cfg)
      }
      onConfigChanged(cfg)
    },
    onConfigChange: onConfigChanged,
  })

  setupWatcher()
  setupScheduler()
  registerDistractionGuard(() => effectiveConfig())

  config.watchConfig((newConfig) => {
    cfg = newConfig
    setupWatcher()
    setupScheduler()
    registerDistractionGuard(() => effectiveConfig())
    trayHandle.refresh(cfg)
    refresh()
  })

  // First tick immediately rather than waiting a full interval.
  tick()
})

app.on("second-instance", () => {
  if (win) {
    win.show()
    win.focus()
  }
})

// Tray-resident app: closing the (invisible, chrome-less) window should
// never quit the process — only the tray's "Quit" item should.
app.on("window-all-closed", (e) => {
  e.preventDefault()
})

app.on("will-quit", () => {
  unregisterDistractionGuard()
})
