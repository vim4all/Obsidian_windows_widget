// The transparent overlay window itself. Click-through by default (mouse
// events pass through to whatever's underneath, like the iOS home-screen
// widget); the tray's "Move widget" toggle temporarily disables click-through
// so the card can be dragged, then saves the new position back to config.

const path = require("path")
const { BrowserWindow, screen } = require("electron")

// Width is fixed (the card fills it via CSS `width: 100%`); height is
// dynamic — the renderer reports its actual content size over IPC and
// resizeToContent() below applies it, so the window is only ever as tall as
// the current task count + heatmap actually need. INITIAL_HEIGHT is just a
// placeholder until that first report lands, moments after load.
const WIDTH = 240
const INITIAL_HEIGHT = 120

function createOverlayWindow(config) {
  const display = screen.getPrimaryDisplay()
  const defaultX = display.workArea.x + display.workArea.width - WIDTH - 20
  const defaultY = display.workArea.y + 20
  const x = config.windowPosition.x ?? defaultX
  const y = config.windowPosition.y ?? defaultY

  const win = new BrowserWindow({
    width: WIDTH,
    height: INITIAL_HEIGHT,
    x,
    y,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: true,
    hasShadow: false,
    show: false,
    fullscreenable: false,
    webPreferences: {
      preload: path.join(__dirname, "..", "renderer", "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  })

  // NOTE: the "screen-saver" always-on-top level (Electron's most aggressive
  // tier) is known to cause exactly this kind of Windows-wide sluggishness —
  // it repeatedly re-asserts itself above the taskbar/Start menu at the OS
  // level. Plain `true` keeps the sticker above normal windows without that.
  win.setAlwaysOnTop(true)
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  win.setIgnoreMouseEvents(true, { forward: true })
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"))

  win.once("ready-to-show", () => win.show())

  return win
}

let moveModeOn = false

function setMoveMode(win, enabled) {
  moveModeOn = enabled
  win.setIgnoreMouseEvents(!enabled, { forward: true })
  win.webContents.send("widget:moveMode", enabled)
}

function isMoveModeOn() {
  return moveModeOn
}

// Width stays fixed (keeps the window's x/left edge stable, which matters
// since the default position is anchored to the screen's right edge); only
// height tracks the renderer's reported content size. Skips the call
// entirely when the height hasn't actually changed — resizing unconditionally
// on every ResizeObserver tick risks a resize->layout->ResizeObserver->resize
// feedback loop, which is exactly the kind of thing that reads as "freezing."
function resizeToContent(win, height) {
  if (!win || win.isDestroyed()) return
  const [currentWidth, currentHeight] = win.getContentSize()
  const clamped = Math.max(40, Math.round(height))
  if (clamped === currentHeight) return
  win.setContentSize(currentWidth, clamped)
}

module.exports = { createOverlayWindow, setMoveMode, isMoveModeOn, resizeToContent, WIDTH, INITIAL_HEIGHT }
