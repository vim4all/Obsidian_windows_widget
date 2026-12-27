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
    // The untouched line body (time range, tags and all) — resolveKeys()
    // needs it, since a key can come from a marker like "🪪" that isn't a
    // tag at all, and the display text below has its tags stripped.
    const lineBody = text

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

    tasks.push({ done, time, text, tags, raw: lineBody })
  }
  return tasks
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---/)
  if (!match) return {}
  const result = {}
  for (const line of match[1].split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_]+):\s*(.+)$/)
    if (m) result[m[1]] = m[2].trim()
  }
  return result
}

// Which frontmatter keys count as habits: config.habits when it lists any
// (normally from the vault's task config note), otherwise every key whose
// value is literally true/false — minus the rest-day key, which is a
// true/false flag but not a habit (a `day_off: false` must not read as a
// missed habit).
function habitCompletion(frontmatter, config = {}) {
  const isBool = (k) => frontmatter[k] === "true" || frontmatter[k] === "false"
  const habitKeys =
    Array.isArray(config.habits) && config.habits.length > 0
      ? config.habits.filter(isBool)
      : Object.keys(frontmatter).filter((k) => k !== config.restDayFrontmatterKey && isBool(k))
  if (habitKeys.length === 0) return null
  const done = habitKeys.filter((k) => frontmatter[k] === "true").length
  return { done, total: habitKeys.length }
}

function isRestDay(frontmatter, config) {
  return frontmatter[config.restDayFrontmatterKey] === "true"
}

// --- Vault task config (shared vocabulary) ---------------------------------
// The vault keeps one note (config.taskConfigPath) whose first ```json block
// holds the task vocabulary shared with ../obsidian_browser_widget, the iOS
// script and the vault's own Dataview reports. Same functions, same rules as
// the browser's src/vault.js — keep them in sync.

// First ```json fenced block of a note, parsed; null for no block, invalid
// JSON, or JSON that isn't an object.
function parseTaskConfigNote(markdown) {
  if (typeof markdown !== "string") return null
  const m = markdown.match(/```json[^\S\n]*\r?\n([\s\S]*?)\r?\n```/)
  if (!m) return null
  try {
    const cfg = JSON.parse(m[1])
    return cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : null
  } catch (e) {
    return null
  }
}

// Overlays the note's vocabulary (colours, folder, heading, rest-day key,
// habits) on config.json's values; behaviour settings are untouched. The
// parsed note rides along as config.vaultTaskConfig (null when absent).
function applyVaultTaskConfig(config, taskCfg) {
  if (!taskCfg || typeof taskCfg !== "object") return { ...config, vaultTaskConfig: null }
  const next = { ...config, vaultTaskConfig: taskCfg }
  const str = (v) => typeof v === "string" && v.trim() !== ""
  if (taskCfg.domains && typeof taskCfg.domains === "object") {
    const colors = {}
    for (const [tag, def] of Object.entries(taskCfg.domains)) {
      if (def && str(def.color)) colors[tag] = def.color
    }
    if (Object.keys(colors).length > 0) next.tagColors = colors
  }
  if (str(taskCfg.dailyFolder)) next.dailyFolder = taskCfg.dailyFolder
  if (str(taskCfg.plannerHeading)) next.headingPattern = taskCfg.plannerHeading
  if (str(taskCfg.restDayKey)) next.restDayFrontmatterKey = taskCfg.restDayKey
  if (Array.isArray(taskCfg.habits)) next.habits = taskCfg.habits.filter(str)
  return next
}

// Reads config.taskConfigPath (vault-relative) and overlays it. Never
// throws: anything missing or invalid keeps config.json's values.
function withVaultTaskConfig(config) {
  if (!config.vaultPath || !config.taskConfigPath) return { ...config, vaultTaskConfig: null }
  try {
    const p = path.join(config.vaultPath, ...config.taskConfigPath.split("/"))
    if (!fs.existsSync(p)) return { ...config, vaultTaskConfig: null }
    return applyVaultTaskConfig(config, parseTaskConfigNote(fs.readFileSync(p, "utf8")))
  } catch (e) {
    return { ...config, vaultTaskConfig: null }
  }
}

// Project key(s) a task line counts toward — identical rules to the task
// config note, the vault's Dataview keysOf() and both sibling ports:
// explicit #p/<key> tags → else the first key whose `marker` is in the line
// → else the defaultKey of the first tag (by appearance) that is a domain
// with one → else none. rawText is parseTasks' `raw`.
function resolveKeys(rawText, vaultCfg) {
  const explicit = [...rawText.matchAll(/#p\/([a-z0-9-]+)/g)].map((m) => m[1])
  if (explicit.length > 0) return explicit
  if (!vaultCfg) return []
  for (const [key, def] of Object.entries(vaultCfg.keys || {})) {
    if (def && def.marker && rawText.includes(def.marker)) return [key]
  }
  for (const m of rawText.matchAll(/#([\w][\w/-]*)/g)) {
    const def = vaultCfg.domains && vaultCfg.domains[m[1]]
    if (def && def.defaultKey) return [def.defaultKey]
  }
  return []
}

// Tags that are neither a known domain nor p/<known key> — usually a typo.
// Empty without a vault config.
function unknownTags(tags, vaultCfg) {
  if (!vaultCfg) return []
  const domains = vaultCfg.domains || {}
  const keys = vaultCfg.keys || {}
  return tags.filter((t) => {
    if (Object.prototype.hasOwnProperty.call(domains, t)) return false
    if (t.startsWith("p/") && Object.prototype.hasOwnProperty.call(keys, t.slice(2))) return false
    return true
  })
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
  return { completion: habitCompletion(frontmatter, config), restDay: isRestDay(frontmatter, config) }
}

function buildWeekHabitData(config, days = 7) {
  const result = []
  for (let offset = days - 1; offset >= 0; offset--) {
    const date = dateForOffset(offset)
    const id = dateId(date)
    const p = notePath(config, id)
    let completion = null
    if (fs.existsSync(p)) {
      completion = habitCompletion(parseFrontmatter(fs.readFileSync(p, "utf8")), config)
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
  parseTaskConfigNote,
  applyVaultTaskConfig,
  withVaultTaskConfig,
  resolveKeys,
  unknownTags,
  obsidianNoteURL,
  parseTimeRange,
  isTaskOverdue,
  dayInfoForOffset,
  buildWeekHabitData,
  tomorrowPlanStatus,
}
