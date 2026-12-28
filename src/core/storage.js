'use strict'

const { BACKUP_SCHEMA, VERSION } = require('./version.js')

const STORAGE_KEYS = {
  selected: 'dsh-project-scope:selected-workspace',
  favorites: 'dsh-project-scope:favorites',
  rules: 'dsh-project-scope:project-rules',
  titles: 'dsh-project-scope:project-titles',
  sessionRules: 'dsh-project-scope:session-rules',
  order: 'dsh-project-scope:order:v1',
}

const ALL_KEYS = Object.values(STORAGE_KEYS)
const RECOVERY_SUFFIX = ':recovery'
const MAX_FAVORITES = 5000
const MAX_ENTRIES = 20000
const MAX_IDS = 20000
const MAX_STRING = 4096
const MAX_BACKUP_CHARS = 2000000
const DANGEROUS_KEYS = new Set(['__proto__', 'prototype', 'constructor'])

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function defaultOrder() {
  return {
    version: 1,
    project: { mode: 'recent', ids: [] },
    sessions: {},
  }
}

function defaultData() {
  return {
    selectedId: null,
    favorites: [],
    rules: {},
    titles: {},
    sessionRules: {},
    order: defaultOrder(),
  }
}

function uniqueStrings(list) {
  const seen = new Set()
  const out = []
  for (const item of list) {
    if (typeof item !== 'string' || item === '' || seen.has(item)) continue
    seen.add(item)
    out.push(item)
    if (out.length >= MAX_IDS) break
  }
  return out
}

function readIdList(value, { strict = false } = {}) {
  if (value === undefined && !strict) return { ok: true, value: [] }
  if (!Array.isArray(value)) return { ok: false }
  if (value.length > MAX_IDS * 2) return { ok: false }
  for (const item of value) {
    if (typeof item !== 'string' || item.length > MAX_STRING) return { ok: false }
  }
  return { ok: true, value: uniqueStrings(value).filter((item) => item !== '') }
}

function normalizeOrder(value, { strict = false } = {}) {
  if (!isPlainObject(value)) return { ok: false }
  const version = value.version === undefined && !strict ? 1 : value.version
  if (version !== 1) return { ok: false }
  const projectSource = value.project === undefined && !strict ? {} : value.project
  if (!isPlainObject(projectSource)) return { ok: false }
  const projectMode = projectSource.mode === undefined && !strict ? 'recent' : projectSource.mode
  if (projectMode !== 'recent' && projectMode !== 'manual') return { ok: false }
  const projectIds = readIdList(projectSource.ids, { strict })
  if (!projectIds.ok) return { ok: false }

  const sessionsSource = value.sessions === undefined && !strict ? {} : value.sessions
  if (!isPlainObject(sessionsSource)) return { ok: false }
  const sessions = {}
  let count = 0
  for (const key of Object.keys(sessionsSource)) {
    if (DANGEROUS_KEYS.has(key) || key.length > MAX_STRING) return { ok: false }
    if (++count > MAX_ENTRIES) return { ok: false }
    const entry = sessionsSource[key]
    if (!isPlainObject(entry)) return { ok: false }
    const mode = entry.mode === undefined && !strict ? 'recent' : entry.mode
    if (mode !== 'recent' && mode !== 'manual') return { ok: false }
    const ids = readIdList(entry.ids, { strict })
    if (!ids.ok) return { ok: false }
    sessions[key] = { mode, ids: ids.value }
  }
  return {
    ok: true,
    value: {
      version: 1,
      project: { mode: projectMode, ids: projectIds.value },
      sessions,
    },
  }
}

function parseFavoritesValue(value, { strict = false } = {}) {
  if (!Array.isArray(value)) return { ok: false }
  if (value.length > MAX_FAVORITES * 2) return { ok: false }
  const out = []
  const seen = new Set()
  for (const entry of value) {
    if (!isPlainObject(entry) || typeof entry.key !== 'string' || entry.key === '' || entry.key.length > MAX_STRING) {
      if (strict) return { ok: false }
      continue
    }
    if (seen.has(entry.key)) continue
    if (entry.at !== undefined && (typeof entry.at !== 'number' || !Number.isFinite(entry.at))) {
      if (strict) return { ok: false }
      continue
    }
    seen.add(entry.key)
    out.push({ key: entry.key, at: entry.at || 0 })
    if (out.length >= MAX_FAVORITES) break
  }
  return { ok: true, value: out }
}

function parseStringMap(value, { lowerKeys = false, strict = false } = {}) {
  if (!isPlainObject(value)) return { ok: false }
  const out = {}
  let count = 0
  for (const rawKey of Object.keys(value)) {
    if (DANGEROUS_KEYS.has(rawKey)) {
      if (strict) return { ok: false }
      continue
    }
    const rawValue = value[rawKey]
    if (typeof rawKey !== 'string' || rawKey === '' || typeof rawValue !== 'string' || rawValue === '') {
      if (strict) return { ok: false }
      continue
    }
    if (rawKey.length > MAX_STRING || rawValue.length > MAX_STRING) {
      if (strict) return { ok: false }
      continue
    }
    const key = lowerKeys ? rawKey.toLowerCase() : rawKey
    if (++count > MAX_ENTRIES) {
      if (strict) return { ok: false }
      break
    }
    out[key] = rawValue
  }
  return { ok: true, value: out }
}

function parseFavorites(raw) {
  try {
    return parseFavoritesValue(JSON.parse(raw))
  } catch {
    return { ok: false }
  }
}

function parseRules(raw) {
  try {
    return parseStringMap(JSON.parse(raw), { lowerKeys: true })
  } catch {
    return { ok: false }
  }
}

function parseTitles(raw) {
  try {
    return parseStringMap(JSON.parse(raw), { lowerKeys: true })
  } catch {
    return { ok: false }
  }
}

function parseSessionRules(raw) {
  try {
    return parseStringMap(JSON.parse(raw))
  } catch {
    return { ok: false }
  }
}

function parseOrder(raw) {
  try {
    return normalizeOrder(JSON.parse(raw))
  } catch {
    return { ok: false }
  }
}

function readText(storage, key) {
  try {
    return { ok: true, value: storage.getItem(key) }
  } catch {
    return { ok: false, value: null }
  }
}

function quarantine(storage, key, raw) {
  try {
    storage.setItem(key + RECOVERY_SUFFIX, raw)
    return { ok: true }
  } catch {
    return { ok: false }
  }
}

function loadOne(storage, state, key, parser, fallback) {
  const read = readText(storage, key)
  if (!read.ok) {
    state.available = false
    return fallback
  }
  if (read.value === null || read.value === undefined) return fallback
  const parsed = parser(read.value)
  if (parsed.ok) return parsed.value
  const saved = quarantine(storage, key, read.value)
  state.issues.push({ code: saved.ok ? 'storage.parse_failed' : 'storage.recovery_failed', key })
  if (!saved.ok) state.blocked.push(key)
  return fallback
}

function loadPersisted(storage) {
  const state = { available: true, issues: [], blocked: [] }
  const defaults = defaultData()
  if (!storage || typeof storage.getItem !== 'function') {
    return { data: defaults, issues: [{ code: 'storage.unavailable', key: 'localStorage' }], blocked: ALL_KEYS.slice(), available: false }
  }
  const selectedRead = readText(storage, STORAGE_KEYS.selected)
  let selectedId = null
  if (!selectedRead.ok) {
    state.available = false
  } else if (typeof selectedRead.value === 'string' && selectedRead.value !== '') {
    selectedId = selectedRead.value
  }
  const data = {
    selectedId,
    favorites: loadOne(storage, state, STORAGE_KEYS.favorites, parseFavorites, []),
    rules: loadOne(storage, state, STORAGE_KEYS.rules, parseRules, {}),
    titles: loadOne(storage, state, STORAGE_KEYS.titles, parseTitles, {}),
    sessionRules: loadOne(storage, state, STORAGE_KEYS.sessionRules, parseSessionRules, {}),
    order: loadOne(storage, state, STORAGE_KEYS.order, parseOrder, defaultOrder()),
  }
  if (state.available === false) {
    state.issues.push({ code: 'storage.unavailable', key: 'localStorage' })
  }
  return { data, issues: state.issues, blocked: state.blocked, available: state.available }
}

function writeRaw(storage, key, raw) {
  try {
    storage.setItem(key, raw)
    return { ok: true }
  } catch {
    return { ok: false, code: 'storage.write_failed', key }
  }
}

function saveSelected(storage, selectedId) {
  if (selectedId === null || selectedId === undefined || selectedId === '') {
    try {
      storage.removeItem(STORAGE_KEYS.selected)
      return { ok: true }
    } catch {
      return { ok: false, code: 'storage.write_failed', key: STORAGE_KEYS.selected }
    }
  }
  return writeRaw(storage, STORAGE_KEYS.selected, String(selectedId))
}

function saveFavorites(storage, favorites) {
  return writeRaw(storage, STORAGE_KEYS.favorites, JSON.stringify(favorites || []))
}

function saveRules(storage, rules) {
  return writeRaw(storage, STORAGE_KEYS.rules, JSON.stringify(rules || {}))
}

function saveTitles(storage, titles) {
  return writeRaw(storage, STORAGE_KEYS.titles, JSON.stringify(titles || {}))
}

function saveSessionRules(storage, sessionRules) {
  return writeRaw(storage, STORAGE_KEYS.sessionRules, JSON.stringify(sessionRules || {}))
}

function saveOrder(storage, order) {
  return writeRaw(storage, STORAGE_KEYS.order, JSON.stringify(order || defaultOrder()))
}

function exportBackup(data, now = new Date()) {
  return {
    schema: BACKUP_SCHEMA,
    exportedAt: now.toISOString(),
    pluginVersion: VERSION,
    data: {
      selectedWorkspace: data.selectedId ?? null,
      favorites: data.favorites,
      projectRules: data.rules,
      projectTitles: data.titles,
      sessionRules: data.sessionRules,
      order: data.order,
    },
  }
}

function backupCounts(data) {
  return {
    favorites: data.favorites.length,
    rules: Object.keys(data.rules).length,
    titles: Object.keys(data.titles).length,
    sessionRules: Object.keys(data.sessionRules).length,
    projectOrder: data.order.project.ids.length,
    sessionOrders: Object.keys(data.order.sessions).length,
  }
}

function parseBackupText(text) {
  if (typeof text !== 'string') return { ok: false, code: 'backup.not_text' }
  if (text.length > MAX_BACKUP_CHARS) return { ok: false, code: 'backup.too_large' }
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, code: 'backup.invalid_json' }
  }
  if (!isPlainObject(parsed) || parsed.schema !== BACKUP_SCHEMA) {
    return { ok: false, code: 'backup.unknown_schema' }
  }
  if (!isPlainObject(parsed.data)) return { ok: false, code: 'backup.invalid_data' }
  const source = parsed.data
  let selectedId = null
  if (source.selectedWorkspace !== undefined && source.selectedWorkspace !== null) {
    if (typeof source.selectedWorkspace !== 'string' || source.selectedWorkspace.length > MAX_STRING) {
      return { ok: false, code: 'backup.invalid_selected' }
    }
    selectedId = source.selectedWorkspace === '' ? null : source.selectedWorkspace
  }
  const favorites = parseFavoritesValue(source.favorites, { strict: true })
  if (!favorites.ok) return { ok: false, code: 'backup.invalid_favorites' }
  const rules = parseStringMap(source.projectRules, { lowerKeys: true, strict: true })
  if (!rules.ok) return { ok: false, code: 'backup.invalid_rules' }
  const titles = parseStringMap(source.projectTitles, { lowerKeys: true, strict: true })
  if (!titles.ok) return { ok: false, code: 'backup.invalid_titles' }
  const sessionRules = parseStringMap(source.sessionRules, { strict: true })
  if (!sessionRules.ok) return { ok: false, code: 'backup.invalid_session_rules' }
  const order = normalizeOrder(source.order, { strict: true })
  if (!order.ok) return { ok: false, code: 'backup.invalid_order' }
  const data = {
    selectedId,
    favorites: favorites.value,
    rules: rules.value,
    titles: titles.value,
    sessionRules: sessionRules.value,
    order: order.value,
  }
  return { ok: true, data, counts: backupCounts(data) }
}

function applyBackup(storage, data) {
  const writes = [
    saveSelected(storage, data.selectedId),
    saveFavorites(storage, data.favorites),
    saveRules(storage, data.rules),
    saveTitles(storage, data.titles),
    saveSessionRules(storage, data.sessionRules),
    saveOrder(storage, data.order),
  ]
  const errors = writes.filter((result) => !result.ok)
  return { ok: errors.length === 0, errors }
}

function resetAll(storage) {
  const errors = []
  for (const key of ALL_KEYS) {
    for (const target of [key, key + RECOVERY_SUFFIX]) {
      try {
        storage.removeItem(target)
      } catch {
        errors.push(target)
      }
    }
  }
  return { ok: errors.length === 0, errors }
}

function storageCounts(data) {
  return backupCounts(data)
}

module.exports = {
  STORAGE_KEYS,
  ALL_KEYS,
  RECOVERY_SUFFIX,
  MAX_BACKUP_CHARS,
  defaultOrder,
  defaultData,
  normalizeOrder,
  loadPersisted,
  saveSelected,
  saveFavorites,
  saveRules,
  saveTitles,
  saveSessionRules,
  saveOrder,
  exportBackup,
  backupCounts,
  parseBackupText,
  applyBackup,
  resetAll,
  storageCounts,
}
