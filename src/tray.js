// Tray icon + menu: the settings surface, since the widget itself is a
// click-through sticker with no chrome of its own. Menu is rebuilt from
// scratch on every state change so its checkboxes always reflect the live
// config rather than going stale between opens.

const path = require("path")
const { Tray, Menu, app, shell } = require("electron")
const config = require("./config")
const { setMoveMode, isMoveModeOn } = require("./window")

let tray = null

function createTray({ win, initialConfig, onReload, onConfigChange }) {
  let cfg = initialConfig

  tray = new Tray(path.join(__dirname, "..", "assets", "tray.png"))
  tray.setToolTip("Obsidian Daily Sticker")

  function persistAndNotify(next) {
    cfg = next
    config.saveConfig(cfg)
    onConfigChange(cfg)
    rebuild()
  }

  function rebuild() {
    const menu = Menu.buildFromTemplate([
      { label: "Obsidian Daily Sticker", enabled: false },
      { type: "separator" },
      {
        label: "Move widget",
        type: "checkbox",
        checked: isMoveModeOn(),
        click: (item) => {
          if (item.checked) {
            setMoveMode(win, true)
          } else {
            setMoveMode(win, false)
            const bounds = win.getBounds()
            persistAndNotify({ ...cfg, windowPosition: { x: bounds.x, y: bounds.y } })
          }
        },
      },
      {
        label: "Show widget",
        type: "checkbox",
        checked: win.isVisible(),
        click: (item) => (item.checked ? win.show() : win.hide()),
      },
      { type: "separator" },
      {
        label: "Open vault folder",
        enabled: !!cfg.vaultPath,
        click: () => cfg.vaultPath && shell.openPath(cfg.vaultPath),
      },
      { label: "Edit config...", click: () => shell.openPath(config.getConfigPath()) },
      { label: "Reload", click: () => onReload() },
      { type: "separator" },
      {
        label: "Notifications enabled",
        type: "checkbox",
        checked: cfg.notificationsEnabled,
        click: (item) => persistAndNotify({ ...cfg, notificationsEnabled: item.checked }),
      },
      {
        label: "Launch at login",
        type: "checkbox",
        checked: cfg.launchAtLogin,
        click: (item) => {
          app.setLoginItemSettings({ openAtLogin: item.checked })
          persistAndNotify({ ...cfg, launchAtLogin: item.checked })
        },
      },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ])
    tray.setContextMenu(menu)
  }

  rebuild()
  // Window visibility can change outside a tray click (e.g. the initial
  // ready-to-show), so keep the "Show widget" checkbox honest for those too.
  win.on("show", rebuild)
  win.on("hide", rebuild)

  return {
    refresh: (newConfig) => {
      cfg = newConfig
      rebuild()
    },
  }
}

module.exports = { createTray }
