const card = document.getElementById("card")
const placeholder = document.getElementById("placeholder")
const tasksEl = document.getElementById("tasks")
const moreEl = document.getElementById("more")
const heatmapEl = document.getElementById("heatmap")

const MAX_VISIBLE_TASKS = 8
const GREEN_LEVELS = ["#9be9a8", "#40c463", "#30a14e", "#216e39"]

function render(data) {
  if (typeof data.windowOpacity === "number") {
    document.documentElement.style.setProperty("--card-alpha", data.windowOpacity)
  }
  if (data.overdueColor) {
    document.documentElement.style.setProperty("--overdue-color", data.overdueColor)
  }

  tasksEl.innerHTML = ""
  moreEl.hidden = true
  placeholder.hidden = true

  if (data.error) {
    placeholder.hidden = false
    placeholder.textContent = data.error
  } else if (!data.tasks || data.tasks.length === 0) {
    placeholder.hidden = false
    placeholder.textContent = data.vaultConfigured === false
      ? "Pick a vault folder from the tray menu to get started."
      : "No tasks in Day planner."
  } else {
    const ordered = [...data.tasks].sort((a, b) => Number(a.done) - Number(b.done))
    const visible = ordered.slice(0, MAX_VISIBLE_TASKS)
    for (const task of visible) {
      tasksEl.appendChild(renderTaskRow(task, data.tagColors, data.defaultTagColor, data.overdueTaskStyle))
    }
    if (ordered.length > MAX_VISIBLE_TASKS) {
      moreEl.hidden = false
      moreEl.textContent = `+${ordered.length - MAX_VISIBLE_TASKS} more`
    }
  }

  renderHeatmap(data.week || [])
}

function renderTaskRow(task, tagColors, defaultTagColor, overdueTaskStyle) {
  const row = document.createElement("div")
  let className = "task-row" + (task.done ? " done" : "")
  if (task.overdue && overdueTaskStyle && overdueTaskStyle !== "none") {
    className += " overdue"
    if (overdueTaskStyle === "flash") className += " overdue-flash"
  }
  row.className = className

  const dot = document.createElement("div")
  dot.className = "task-dot"
  dot.textContent = task.done ? "✓" : ""
  row.appendChild(dot)

  if (task.time) {
    const time = document.createElement("span")
    time.className = "task-time"
    time.textContent = task.time
    row.appendChild(time)
  }

  const text = document.createElement("span")
  text.className = "task-text"
  text.textContent = task.text
  row.appendChild(text)

  // Unknown tags (typos like #trst) shown by name — only ever present when
  // the vault's task config note loaded. Same as the browser version.
  for (const unknown of task.unknownTags || []) {
    const warn = document.createElement("span")
    warn.className = "tag-unknown"
    warn.textContent = `#${unknown}?`
    warn.title = "Not in the vault's task config — typo?"
    row.appendChild(warn)
  }

  if (task.tags && task.tags.length > 0) {
    const tag = document.createElement("span")
    tag.className = "tag-dot"
    tag.style.background = pickTagColor(task.tags, tagColors) || defaultTagColor
    const tagList = task.tags.map((t) => `#${t}`).join(" ")
    tag.title = task.keys && task.keys.length > 0 ? `${tagList} → ${task.keys.join(", ")}` : tagList
    row.appendChild(tag)
  }

  return row
}

// Colour from the first tag that has one, not blindly the first tag —
// "X #p/dcr #tstrt" stays startup-coloured. Same rule as the other ports.
function pickTagColor(tags, tagColors) {
  if (!tagColors) return null
  const hit = tags.find((t) => Object.prototype.hasOwnProperty.call(tagColors, t))
  return hit ? tagColors[hit] : null
}

// Deliberately just the colored squares — no "Last 7 Days" title, no
// weekday-letter labels underneath. Both were cut for taking up vertical
// space the squares alone don't need; the color is the information.
function renderHeatmap(week) {
  heatmapEl.innerHTML = ""
  heatmapEl.hidden = week.length === 0
  for (const day of week) {
    const square = document.createElement("div")
    square.className = "heatmap-square"
    square.style.background = levelColor(day)
    heatmapEl.appendChild(square)
  }
}

function levelColor(day) {
  if (!day.completion || day.completion.total === 0) return "var(--divider)"
  const ratio = day.completion.done / day.completion.total
  if (ratio === 0) return "#8e8e93"
  const idx = Math.min(GREEN_LEVELS.length - 1, Math.ceil(ratio * GREEN_LEVELS.length) - 1)
  return GREEN_LEVELS[idx]
}

window.widget.onData(render)
window.widget.onMoveMode((enabled) => {
  document.body.classList.toggle("move-mode", enabled)
})

// Keeps the window sized to exactly what the card needs — no fixed height,
// so a short task list (or move-mode's extra handle) never leaves dead
// space or gets clipped. Width is fixed by CSS (`width: 100%` on .card)
// and never reported back; only height varies. Only reports when the
// rounded height actually changes, so a resize the main process just
// applied can't bounce straight back and forth over IPC.
let lastReportedHeight = null
const resizeObserver = new ResizeObserver(() => {
  const rect = card.getBoundingClientRect()
  const height = Math.ceil(rect.height)
  if (height === lastReportedHeight) return
  lastReportedHeight = height
  window.widget.reportSize({ width: rect.width, height })
})
resizeObserver.observe(card)
