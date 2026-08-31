// The reminder/nag system, ported 1:1 from the eight `notifiers` in the
// Scriptable script. There it had to piggyback on the widget's own
// (throttled, ~15-30min) refresh cycle since iOS gives widgets no timer API.
// Here the app is a normal persistent process, so main.js just calls
// runNotifiers() on a plain setInterval — but the hour windows, per-notifier
// rate limits, and CATCH_UP_WINDOW_HOURS tolerance are kept as-is, both to
// preserve the exact behavior and because an exact-hour check is still
// fragile if the machine sleeps through it.

const { Notification, shell } = require("electron")
const vault = require("./vault")
const store = require("./store")

const REMINDER_MESSAGES = [
  "Stay off the reels — future you will thank you.",
  "Quick check: is what you're doing right now moving the needle?",
  "Close the distraction. Open the task list.",
  "30 focused minutes beat 30 scrolled ones.",
  "Still here? Good. Back to the plan.",
]

const PLANNING_NAG_MESSAGES = [
  "Tomorrow doesn't plan itself. Go write it. NOW.",
  "Still no plan for tomorrow. This will keep buzzing until you fix it.",
  "You know exactly what to do. Open the vault.",
  "No tasks, no tomorrow. This is your problem right now.",
  "Every ten minutes until tomorrow has a plan. Your call how long that takes.",
]

const UNDONE_NAG_MESSAGES = [
  "The day isn't over and neither is your list.",
  "Unchecked boxes don't check themselves.",
  "This keeps buzzing every ten minutes until these are done.",
  "Still open. Still yours. Go.",
]

function sendNotification(title, body, options = {}) {
  if (!Notification.isSupported()) return
  const n = new Notification({
    title,
    body,
    urgency: options.urgent ? "critical" : "normal", // Linux-only; harmless elsewhere
  })
  if (options.openURL) {
    n.on("click", () => shell.openExternal(options.openURL))
  }
  n.show()
  // Windows doesn't let Electron pick a per-notification sound the way iOS's
  // "alarm" sound did, so the harsher nags add a system beep as a stand-in.
  if (options.urgent) {
    try {
      shell.beep()
    } catch (e) {
      // no-op — beep is a nice-to-have, never worth failing a nag over
    }
  }
}

function hashString(s) {
  let h = 5381
  for (let i = 0; i < s.length; i++) {
    h = (h * 33) ^ s.charCodeAt(i)
  }
  return (h >>> 0).toString(36)
}

function focusReminderMessage(tasks) {
  const base = REMINDER_MESSAGES[Math.floor(Math.random() * REMINDER_MESSAGES.length)]
  const pending = tasks.filter((t) => !t.done)
  if (pending.length === 0) return base
  const priority = pending.find((t) => t.tags.includes("timp")) || pending[0]
  return `${base}\nNext up: ${priority.text}`
}

// Nags harder the more important work is still open; goes quiet once
// everything's done instead of pestering for the rest of the day.
function computeReminderInterval(config, tasks) {
  const pending = tasks.filter((t) => !t.done)
  if (pending.length === 0) return Infinity
  const importantPending = pending.filter((t) => t.tags.includes("timp")).length
  if (importantPending >= 2) return Math.max(10, config.reminderIntervalMinutes / 2)
  if (importantPending === 1) return Math.max(15, (config.reminderIntervalMinutes * 2) / 3)
  return config.reminderIntervalMinutes
}

async function maybeSendFocusReminder(config, tasks, isRestDayToday) {
  if (!config.remindersEnabled || isRestDayToday) return
  const now = new Date()
  if (!config.workDays.includes(now.getDay())) return
  if (now.getHours() < config.workStartHour || now.getHours() >= config.workEndHour) return

  const interval = computeReminderInterval(config, tasks)
  if (!Number.isFinite(interval)) return

  const elapsedMin = (Date.now() - store.getTimestamp("lastFocusReminder")) / 60000
  if (elapsedMin < interval) return

  sendNotification("Stick to the plan", focusReminderMessage(tasks), {
    openURL: vault.obsidianNoteURL(config, vault.todayId()),
  })
  store.setTimestamp("lastFocusReminder", Date.now())
}

async function maybeSendMorningKickoff(config, tasks, isRestDayToday) {
  if (isRestDayToday) return
  const now = new Date()
  if (
    now.getHours() < config.morningKickoffHour ||
    now.getHours() >= config.morningKickoffHour + config.catchUpWindowHours
  )
    return
  const today = vault.todayId()
  if (store.dateEquals("lastMorningDate", today)) return

  const pending = tasks.filter((t) => !t.done)
  if (pending.length === 0) return
  const top = pending.find((t) => t.tags.includes("timp")) || pending[0]

  sendNotification("First move", `Start here: ${top.text}`, {
    openURL: vault.obsidianNoteURL(config, today),
  })
  store.setDate("lastMorningDate", today)
}

async function maybeSendEveningSummary(config, tasks, isRestDayToday) {
  if (isRestDayToday) return
  const now = new Date()
  if (
    now.getHours() < config.eveningSummaryHour ||
    now.getHours() >= config.eveningSummaryHour + config.catchUpWindowHours
  )
    return
  const today = vault.todayId()
  if (store.dateEquals("lastEveningDate", today)) return
  if (tasks.length === 0) return

  const done = tasks.filter((t) => t.done).length
  const pending = tasks.filter((t) => !t.done)
  const pendingImportant = pending.filter((t) => t.tags.includes("timp"))

  let body = `${done}/${tasks.length} tasks done today.`
  if (pendingImportant.length > 0) {
    body += ` Still open: ${pendingImportant.map((t) => t.text).join(", ")}`
  } else if (pending.length > 0) {
    body += ` ${pending.length} minor task(s) left.`
  } else {
    body += " Everything's closed out — nice."
  }

  sendNotification("Day wrap-up", body, { openURL: vault.obsidianNoteURL(config, today) })
  store.setDate("lastEveningDate", today)
}

async function maybeSendPlanningNag(config) {
  const now = new Date()
  if (now.getHours() < config.planningNagHour) return

  let status
  try {
    status = vault.tomorrowPlanStatus(config)
  } catch (e) {
    return // can't reach the vault right now — don't nag about something unverifiable
  }
  if (status.restDay || !status.missing) return

  const elapsedMin = (Date.now() - store.getTimestamp("lastPlanningNag")) / 60000
  if (elapsedMin < config.planningNagIntervalMinutes) return

  const message = PLANNING_NAG_MESSAGES[Math.floor(Math.random() * PLANNING_NAG_MESSAGES.length)]
  sendNotification("⚠️ No plan for tomorrow", message, {
    urgent: true,
    openURL: vault.obsidianNoteURL(config, status.id),
  })
  store.setTimestamp("lastPlanningNag", Date.now())
}

async function maybeSendUndoneTasksNag(config, tasks, isRestDayToday) {
  if (isRestDayToday) return
  const now = new Date()
  if (now.getHours() < config.undoneNagHour) return

  const pending = tasks.filter((t) => !t.done)
  if (pending.length === 0) return

  const elapsedMin = (Date.now() - store.getTimestamp("lastUndoneNag")) / 60000
  if (elapsedMin < config.undoneNagIntervalMinutes) return

  const base = UNDONE_NAG_MESSAGES[Math.floor(Math.random() * UNDONE_NAG_MESSAGES.length)]
  const listed = pending.slice(0, 3).map((t) => t.text)
  const more = pending.length > listed.length ? ` (+${pending.length - listed.length} more)` : ""
  const title = `⚠️ ${pending.length} task${pending.length === 1 ? "" : "s"} still undone`

  sendNotification(title, `${base}\n${listed.join(", ")}${more}`, {
    urgent: true,
    openURL: vault.obsidianNoteURL(config, vault.todayId()),
  })
  store.setTimestamp("lastUndoneNag", Date.now())
}

// Fires when a task's own scheduled time range starts, and again if it ends
// with the task still unchecked. Dedup key is a hash of time+text so it
// resets naturally when tomorrow's note reuses the same time slot with
// different (or no) text.
async function maybeSendTimeBlockNudges(config, tasks, isRestDayToday) {
  if (!config.timeBlockNudgesEnabled || isRestDayToday) return
  const now = new Date()
  const today = vault.todayId()
  const catchUpMs = config.timeBlockCatchUpMinutes * 60000
  const noteURL = vault.obsidianNoteURL(config, today)

  for (const task of tasks) {
    if (!task.time) continue
    const range = vault.parseTimeRange(task.time)
    if (!range) continue

    const id = hashString(`${task.time}|${task.text}`)
    const startKey = `blockStart.${id}`
    const endKey = `blockEnd.${id}`

    const startDue = now >= range.start && now.getTime() < range.start.getTime() + catchUpMs
    if (startDue && !store.dateEquals(startKey, today)) {
      sendNotification("Block starting", task.text, { openURL: noteURL })
      store.setDate(startKey, today)
    }

    if (!task.done) {
      const endDue = now >= range.end && now.getTime() < range.end.getTime() + catchUpMs
      if (endDue && !store.dateEquals(endKey, today)) {
        sendNotification("Block ended, still open", task.text, { openURL: noteURL })
        store.setDate(endKey, today)
      }
    }
  }
}

async function maybeSendWeeklyReview(config) {
  const now = new Date()
  if (now.getDay() !== config.weeklyReviewDay) return
  if (
    now.getHours() < config.weeklyReviewHour ||
    now.getHours() >= config.weeklyReviewHour + config.catchUpWindowHours
  )
    return
  const today = vault.todayId()
  if (store.dateEquals("lastWeeklyReview", today)) return

  let weekData
  try {
    weekData = vault.buildWeekHabitData(config)
  } catch (e) {
    return // vault not reachable right now
  }

  const withData = weekData.filter((d) => d.completion && d.completion.total > 0)
  if (withData.length === 0) return

  const totalDone = withData.reduce((sum, d) => sum + d.completion.done, 0)
  const totalPossible = withData.reduce((sum, d) => sum + d.completion.total, 0)
  const pct = Math.round((totalDone / totalPossible) * 100)
  const zeroDays = withData.filter((d) => d.completion.done === 0).length

  let body = `Habits this week: ${pct}% (${totalDone}/${totalPossible}).`
  body += zeroDays > 0 ? ` ${zeroDays} day(s) at zero.` : " No zero days — keep it up."

  sendNotification("Weekly review", body, { openURL: vault.obsidianNoteURL(config, today) })
  store.setDate("lastWeeklyReview", today)
}

async function maybeSendStreakBreakAlert(config) {
  const today = vault.todayId()
  if (store.dateEquals("lastStreakBreakAlert", today)) return

  let yesterday, dayBefore
  try {
    yesterday = vault.dayInfoForOffset(config, 1)
    dayBefore = vault.dayInfoForOffset(config, 2)
  } catch (e) {
    return // vault not reachable right now
  }

  // A deliberate rest day is never evidence of a broken streak.
  if ((yesterday && yesterday.restDay) || (dayBefore && dayBefore.restDay)) return

  const brokenBothDays =
    yesterday &&
    dayBefore &&
    yesterday.completion &&
    dayBefore.completion &&
    yesterday.completion.total > 0 &&
    yesterday.completion.done === 0 &&
    dayBefore.completion.total > 0 &&
    dayBefore.completion.done === 0
  if (!brokenBothDays) return

  sendNotification("Streak broken", "Habits hit zero two days running. Don't make it three.", {
    openURL: vault.obsidianNoteURL(config, today),
  })
  store.setDate("lastStreakBreakAlert", today)
}

// Each notifier gets its own try/catch — a throw from one must never skip
// the rest for that tick (an earlier bug class in the original script).
async function runNotifiers(config, tasks, isRestDayToday) {
  if (!config.notificationsEnabled) return
  const notifiers = [
    () => maybeSendFocusReminder(config, tasks, isRestDayToday),
    () => maybeSendMorningKickoff(config, tasks, isRestDayToday),
    () => maybeSendEveningSummary(config, tasks, isRestDayToday),
    () => maybeSendPlanningNag(config),
    () => maybeSendUndoneTasksNag(config, tasks, isRestDayToday),
    () => maybeSendTimeBlockNudges(config, tasks, isRestDayToday),
    () => maybeSendWeeklyReview(config),
    () => maybeSendStreakBreakAlert(config),
  ]
  for (const notify of notifiers) {
    try {
      await notify()
    } catch (e) {
      // Never let one notifier's failure block the widget or its siblings.
    }
  }
}

module.exports = { runNotifiers }
