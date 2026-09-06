// Vault reading + daily-note parsing.
// Ported from the Scriptable ObsidianDailyWidget.js FileManager-based logic,
// swapped to Node's fs. Pure functions only — no Electron imports here so
// this module can be unit-tested with plain `node --check` / a future test
// runner without pulling in the app runtime.

const fs = require("fs")
const path = require("path")

function todayId(date = new Date()) {
  return dateId(date)
}

function dateId(date) {
  const y = date.getFullYear()
  const m = String(date.getMonth() + 1).padStart(2, "0")
  const d = String(date.getDate()).padStart(2, "0")
  return `${y}-${m}-${d}`
}

// Mirrors the iOS script's dateForOffset: offsetDays in the past (0 = today).
function dateForOffset(offsetDays) {
  const d = new Date()
  d.setDate(d.getDate() - offsetDays)
  return d
}

function weekdayInitial(date) {
  return ["S", "M", "T", "W", "T", "F", "S"][date.getDay()]
}

function notePath(config, id) {
  return path.join(config.vaultPath, config.dailyFolder, `${id}.md`)
}

function readNote(config, id) {
  const p = notePath(config, id)
  if (!fs.existsSync(p)) return null
  return fs.readFileSync(p, "utf8")
}

function wikiLinkToText(s) {
  return s.replace(/\[\[([^\]|]+)(\|([^\]]+))?\]\]/g, (_, target, _full, alias) => {
    if (alias) return alias
    const parts = target.split("/")
    return parts[parts.length - 1]
  })
}

function headingRegex(config) {
  return new RegExp(`^#+\\s*${escapeRegex(config.headingPattern)}`, "i")
}

function escapeRegex(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function parseTasks(markdown, config) {
  const HEADING_REGEX = headingRegex(config)
  const lines = markdown.split("\n")
  let inPlanner = false
  const tasks = []
  for (const raw of lines) {
    const line = raw.trim()
    if (HEADING_REGEX.test(line)) {
      inPlanner = true
      continue
    }
    if (inPlanner && /^#+\s/.test(line) && !HEADING_REGEX.test(line)) break
    if (!inPlanner) continue

    const m = line.match(/^- \[( |x|X)\]\s*(.*)$/)
    if (!m) continue

    const done = m[1].toLowerCase() === "x"
    let text = m[2].trim()
    if (!text) continue

    // \w+ alone stops at "/", so a project-key tag like #p/dcr would be
    // captured as bare "p" and leave a dangling "/dcr" in the display text.
    // Obsidian tags allow "/" for nesting and "-", so the tag body matches
    // both.
    const tags = [...text.matchAll(/#([\w][\w/-]*)/g)].map((mm) => mm[1])
    text = text.replace(/#[\w][\w/-]*/g, "").trim()
    text = wikiLinkToText(text)

    const timeMatch = text.match(/^(\d{1,2}:\d{2}\s*-\s*\d{1,2}:\d{2}h?)\s*/)
    let time = null
    if (timeMatch) {
      time = timeMatch[1]
      text = text.slice(timeMatch[0].length).trim()
    }

    tasks.push({ done, time, text, tags })
  }
  return tasks
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---/)
  if (!match) return {}
  const result = {}
  for (const line of match[1].split("\n")) {
    const m = line.match(/^([A-Za-z0-9_]+):\s*(.+)$/)
    if (m) result[m[1]] = m[2].trim()
  }
  return result
}

function habitCompletion(frontmatter) {
  const habitKeys = Object.keys(frontmatter).filter(
    (k) => frontmatter[k] === "true" || frontmatter[k] === "false"
  )
  if (habitKeys.length === 0) return null
  const done = habitKeys.filter((k) => frontmatter[k] === "true").length
  return { done, total: habitKeys.length }
}

function isRestDay(frontmatter, config) {
  return frontmatter[config.restDayFrontmatterKey] === "true"
}

function obsidianNoteURL(config, id) {
  const filePath = `${config.dailyFolder}/${id}`
  return `obsidian://open?vault=${encodeURIComponent(config.obsidianVaultName)}&file=${encodeURIComponent(filePath)}`
}

function parseTimeRange(timeStr) {
  const cleaned = timeStr.replace(/h\s*$/i, "").trim()
  const parts = cleaned.split("-").map((s) => s.trim())
  if (parts.length !== 2) return null
  const [startStr, endStr] = parts
  const toDate = (t) => {
    const m = t.match(/^(\d{1,2}):(\d{2})$/)
    if (!m) return null
    const d = new Date()
    d.setHours(Number(m[1]), Number(m[2]), 0, 0)
    return d
  }
  const start = toDate(startStr)
  const end = toDate(endStr)
  if (!start || !end) return null
  return { start, end }
}

// A task is overdue once its own time block has ended and it's still
// unchecked — the same condition maybeSendTimeBlockNudges' "block ended,
// still open" nudge fires on, just re-derived here for display purposes.
function isTaskOverdue(task, now = new Date()) {
  if (task.done || !task.time) return false
  const range = parseTimeRange(task.time)
  if (!range) return false
  return now > range.end
}

function dayInfoForOffset(config, offset) {
  const id = dateId(dateForOffset(offset))
  const p = notePath(config, id)
  if (!fs.existsSync(p)) return null
  const content = fs.readFileSync(p, "utf8")
  const frontmatter = parseFrontmatter(content)
  return { completion: habitCompletion(frontmatter), restDay: isRestDay(frontmatter, config) }
}

function buildWeekHabitData(config, days = 7) {
  const result = []
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = dateForOffset(offset)
    const id = dateId(date)
    const p = notePath(config, id)
    let completion = null
    if (fs.existsSync(p)) {
      completion = habitCompletion(parseFrontmatter(fs.readFileSync(p, "utf8")))
    }
    result.push({ date, id, completion })
  }
  return result
}

// Tomorrow relative to "today" is dateForOffset(-1) (negative = future),
// matching the sign convention used in the original Scriptable script.
function tomorrowPlanStatus(config) {
  const id = dateId(dateForOffset(-1))
  const p = notePath(config, id)
  if (!fs.existsSync(p)) return { missing: true, restDay: false, id }
  const content = fs.readFileSync(p, "utf8")
  return {
    missing: parseTasks(content, config).length === 0,
    restDay: isRestDay(parseFrontmatter(content), config),
    id,
  }
}

module.exports = {
  todayId,
  dateId,
  dateForOffset,
  weekdayInitial,
  notePath,
  readNote,
  wikiLinkToText,
  parseTasks,
  parseFrontmatter,
  habitCompletion,
  isRestDay,
  obsidianNoteURL,
  parseTimeRange,
  isTaskOverdue,
  dayInfoForOffset,
  buildWeekHabitData,
  tomorrowPlanStatus,
}
