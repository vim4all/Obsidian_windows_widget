// Persistent key/value store — the equivalent of the iOS script's Keychain
// usage (getKeychainTimestamp/setKeychainTimestamp/keychainDateEquals). A
// plain JSON file under userData is enough here: unlike Scriptable's widget
// sandbox, this app is a normal long-lived process with regular disk access,
// so there's no need for Keychain's "survives even if other storage is
// briefly unreadable" property the original comment called out.

const fs = require("fs")
const path = require("path")
const { app } = require("electron")

let cache = null

function getStorePath() {
  return path.join(app.getPath("userData"), "state.json")
}

function load() {
  if (cache) return cache
  const p = getStorePath()
  if (fs.existsSync(p)) {
    try {
      cache = JSON.parse(fs.readFileSync(p, "utf8"))
      return cache
    } catch (e) {
      // fall through to empty store
    }
  }
  cache = {}
  return cache
}

function persist() {
  const p = getStorePath()
  fs.mkdirSync(path.dirname(p), { recursive: true })
  fs.writeFileSync(p, JSON.stringify(cache, null, 2), "utf8")
}

function get(key) {
  return load()[key]
}

function set(key, value) {
  load()[key] = value
  persist()
}

function getTimestamp(key) {
  const v = get(key)
  return v ? Number(v) : 0
}

function setTimestamp(key, ts) {
  set(key, String(ts))
}

function dateEquals(key, id) {
  return get(key) === id
}

function setDate(key, id) {
  set(key, id)
}

module.exports = { get, set, getTimestamp, setTimestamp, dateEquals, setDate }
