// Windows has no equivalent of the iOS Shortcuts "App is Opened" automation
// trigger the original script's `runDistractionGuard` relied on, so this
// can't auto-fire before you open a specific app the way Setup B did. What
// it CAN do without any external tooling: a global hotkey that shows the
// same "still open" speed-bump on demand. For tighter integration (auto-
// trigger before launching specific apps), pair this hotkey with an external
// tool like Task Scheduler or AutoHotkey — same spirit as the original's
// Setup A/B being pure OS configuration outside the script itself.

const { globalShortcut, dialog, shell } = require("electron")
const vault = require("./vault")

let registeredAccelerator = null

function registerDistractionGuard(getConfig) {
  unregisterDistractionGuard()
  const config = getConfig()
  const accelerator = config.distractionGuardHotkey
  if (!accelerator) return false
  const ok = globalShortcut.register(accelerator, () => showDistractionGuard(getConfig()))
  registeredAccelerator = ok ? accelerator : null
  return ok
}

function unregisterDistractionGuard() {
  if (registeredAccelerator) {
    globalShortcut.unregister(registeredAccelerator)
    registeredAccelerator = null
  }
}

// Decides whether today actually needs attention, rather than assuming it
// does. Mirrors evaluateGuard() in ../obsidian_browser_widget/src/
// distractionGuard.js — same two conditions, same rest-day escape, same
// shape returned — so the three stay easy to diff. Pure: no Electron, no
// disk, `now` injectable, so it can be reasoned about without launching the
// app.
function evaluateGuard(config, noteExists, tasks, isRestDayToday, now = new Date()) {
  const reasons = []
  let overdueTasks = []

  if (config.guardRespectsRestDay && isRestDayToday) {
    return { needsAttention: false, reasons, overdueTasks }
  }

  if (config.guardOnMissingDailyNote && !noteExists) {
    reasons.push("no-daily-note")
  }

  if (config.guardOnOverdueTask && noteExists) {
    overdueTasks = tasks.filter((t) => vault.isTaskOverdue(t, now))
    if (overdueTasks.length > 0) reasons.push("overdue-tasks")
  }

  return { needsAttention: reasons.length > 0, reasons, overdueTasks }
}

// Builds the dialog body. The old version showed open `#timp` tasks and
// nothing else, which meant it said the same thing whether you were an hour
// past a deadline or perfectly on track — so it read as noise. Now the
// message names the actual problem, and says so plainly when there isn't
// one.
function guardMessage(state, tasks) {
  if (state.reasons.includes("no-daily-note")) {
    return "There's no daily note for today yet.\n\nYou haven't decided what today is for — that's the thing to fix, not the scrolling."
  }

  if (state.reasons.includes("overdue-tasks")) {
    const lines = state.overdueTasks.map((t) => `- ${t.time ? `${t.time}  ` : ""}${t.text}`)
    return `Past their time block, still unchecked:\n${lines.join("\n")}`
  }

  // Nothing overdue. Still worth naming what's left, but without pretending
  // it's urgent — the whole point of the condition is that this case gets a
  // different, quieter answer.
  const pendingImportant = tasks.filter((t) => !t.done && t.tags.includes("timp"))
  if (pendingImportant.length > 0) {
    return `Nothing overdue. Still open:\n${pendingImportant.map((t) => `- ${t.text}`).join("\n")}`
  }
  return "You're on track. Nothing overdue, nothing important left open."
}

async function showDistractionGuard(config) {
  let noteExists = false
  let tasks = []
  let isRestDayToday = false
  let vaultReadable = true

  try {
    const note = vault.readNote(config, vault.todayId())
    noteExists = note !== null
    if (note) {
      tasks = vault.parseTasks(note, config)
      isRestDayToday = vault.isRestDay(vault.parseFrontmatter(note), config)
    }
  } catch (e) {
    // Show the guard even if the vault can't be read right now — but don't
    // let an unreadable vault masquerade as a missing note, which would
    // scold the user for something they didn't do.
    vaultReadable = false
  }

  const state = vaultReadable
    ? evaluateGuard(config, noteExists, tasks, isRestDayToday)
    : { needsAttention: false, reasons: [], overdueTasks: [] }

  const message = vaultReadable
    ? guardMessage(state, tasks)
    : "Couldn't read the vault right now. Check the path in config.json."

  const result = await dialog.showMessageBox({
    type: state.needsAttention ? "warning" : "question",
    title: state.needsAttention ? "Before you scroll..." : "Day planner",
    message,
    buttons: ["Back to work", "Dismiss"],
    defaultId: 0,
    cancelId: 1,
  })

  if (result.response === 0) {
    shell.openExternal(vault.obsidianNoteURL(config, vault.todayId()))
  }
}

module.exports = {
  registerDistractionGuard,
  unregisterDistractionGuard,
  showDistractionGuard,
  evaluateGuard,
}
