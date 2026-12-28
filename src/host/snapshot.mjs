// Validation and whitelist cleaning for the diagnostics snapshot posted by the
// plugin's browser page. The Host keeps and exposes only the cleaned copy, so
// unknown or sensitive client fields never reach the doctor tool or the model.

import { isPlainObject } from './util.mjs'

export const SNAPSHOT_SCHEMA = 'dsh-project-scope/diagnostics@1'
export const MAX_ISSUES = 20
export const MAX_RECENT = 30
export const MAX_TEXT_LENGTH = 120
export const MAX_COUNT_VALUE = 1_000_000

export const CAPABILITY_KEYS = Object.freeze([
  'search', 'addProject', 'editProject', 'revealFolder', 'accessHooks', 'statusHook', 'portal',
])
export const STORAGE_COUNT_KEYS = Object.freeze([
  'favorites', 'rules', 'titles', 'sessionRules', 'projectOrder', 'sessionOrders',
])
export const LEVELS = Object.freeze(['info', 'warn', 'error'])

// Strings above this hard limit reject the whole snapshot; shorter excess is
// cleaned to MAX_TEXT_LENGTH. The request body limit bounds total input size.
const HARD_STRING_LIMIT = 512
const MAX_VALUES = 4096
const ISO_TIME_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/
// Event and issue codes are stable tokens, never free text: no spaces, slashes
// or backslashes, so a path or title cannot be smuggled in through a code.
const CODE_PATTERN = new RegExp(`^[A-Za-z0-9][A-Za-z0-9_.:-]{0,${MAX_TEXT_LENGTH - 1}}$`)
const CONTROL_CHARS = /[\u0000-\u001F\u007F]+/g

/** Thrown when a snapshot does not match the diagnostics@1 contract. */
export class SnapshotError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SnapshotError'
  }
}

/** Fresh all-false capability flags. */
export function zeroCapabilities() {
  const capabilities = {}
  for (const key of CAPABILITY_KEYS) capabilities[key] = false
  return capabilities
}

/** Fresh all-zero storage counts. */
export function zeroStorageCounts() {
  const counts = {}
  for (const key of STORAGE_COUNT_KEYS) counts[key] = 0
  return counts
}

/**
 * Validate the snapshot envelope and return a fresh object containing only the
 * documented fields. Unknown fields are dropped; malformed leaf values are
 * defaulted or dropped instead of being copied through.
 * @param {unknown} input - parsed JSON body.
 * @returns {object} sanitized snapshot.
 * @throws {SnapshotError} when the envelope or a known section is malformed.
 */
export function sanitizeSnapshot(input) {
  if (!isPlainObject(input)) throw new SnapshotError('snapshot must be a JSON object')
  assertBoundedTree(input)
  if (input.schema !== SNAPSHOT_SCHEMA) {
    throw new SnapshotError(`snapshot schema must be "${SNAPSHOT_SCHEMA}"`)
  }
  const generatedAt = sanitizeIsoTime(input.generatedAt)
  if (generatedAt === null) {
    throw new SnapshotError('snapshot generatedAt must be an ISO-8601 date-time string')
  }
  const plugin = optionalObject(input, 'plugin')
  const dsh = optionalObject(input, 'dsh')
  const client = optionalObject(input, 'client')
  const storage = optionalObject(input, 'storage')
  const issues = optionalArray(input, 'issues')
  const recent = optionalArray(input, 'recent')
  return {
    schema: SNAPSHOT_SCHEMA,
    generatedAt,
    plugin: { version: sanitizeText(plugin.version) },
    dsh: { version: sanitizeText(dsh.version), enginesDsh: sanitizeText(dsh.enginesDsh) },
    client: {
      applyStarted: client.applyStarted === true,
      slotRegistered: client.slotRegistered === true,
      mounted: client.mounted === true,
      capabilities: sanitizeCapabilities(client.capabilities),
    },
    storage: {
      available: storage.available === true,
      counts: sanitizeStorageCounts(storage.counts),
      issues: sanitizeCount(storage.issues, 0),
    },
    issues: sanitizeIssues(issues),
    recent: sanitizeRecent(recent),
  }
}

/**
 * Walk the parsed body once before cleaning: reject non-JSON values, oversized
 * strings, and pathologically large or deep structures. Iterative so hostile
 * nesting cannot exhaust the call stack.
 */
function assertBoundedTree(root) {
  const stack = [root]
  let values = 0
  while (stack.length > 0) {
    const value = stack.pop()
    values += 1
    if (values > MAX_VALUES) throw new SnapshotError(`snapshot must contain at most ${MAX_VALUES} values`)
    if (typeof value === 'string') {
      if (value.length > HARD_STRING_LIMIT) {
        throw new SnapshotError(`snapshot strings must be at most ${HARD_STRING_LIMIT} characters`)
      }
    } else if (typeof value === 'number') {
      if (!Number.isFinite(value)) throw new SnapshotError('snapshot numbers must be finite')
    } else if (typeof value === 'boolean' || value === null) {
      // Scalar JSON values need no further checks.
    } else if (Array.isArray(value)) {
      for (const item of value) stack.push(item)
    } else if (isPlainObject(value)) {
      for (const key of Object.keys(value)) stack.push(value[key])
    } else {
      throw new SnapshotError('snapshot must contain only JSON values')
    }
  }
}

function optionalObject(parent, field) {
  const value = parent[field]
  if (value === undefined) return {}
  if (!isPlainObject(value)) throw new SnapshotError(`snapshot field "${field}" must be an object`)
  return value
}

function optionalArray(parent, field) {
  const value = parent[field]
  if (value === undefined) return []
  if (!Array.isArray(value)) throw new SnapshotError(`snapshot field "${field}" must be an array`)
  return value
}

function sanitizeCapabilities(raw) {
  const source = isPlainObject(raw) ? raw : {}
  const result = {}
  for (const key of CAPABILITY_KEYS) result[key] = source[key] === true
  return result
}

function sanitizeStorageCounts(raw) {
  const source = isPlainObject(raw) ? raw : {}
  const result = {}
  for (const key of STORAGE_COUNT_KEYS) result[key] = sanitizeCount(source[key], 0)
  return result
}

function sanitizeIssues(raw) {
  const result = []
  for (const entry of raw) {
    if (result.length >= MAX_ISSUES) break
    if (!isPlainObject(entry)) continue
    const code = sanitizeCode(entry.code)
    if (code === null) continue
    const issue = {
      code,
      level: sanitizeLevel(entry.level, 'warn'),
      count: sanitizeCount(entry.count, 1),
    }
    const lastAt = sanitizeIsoTime(entry.lastAt)
    if (lastAt !== null) issue.lastAt = lastAt
    result.push(issue)
  }
  return result
}

function sanitizeRecent(raw) {
  const result = []
  for (const entry of raw) {
    if (result.length >= MAX_RECENT) break
    if (!isPlainObject(entry)) continue
    const code = sanitizeCode(entry.code)
    if (code === null) continue
    const item = {}
    const t = sanitizeIsoTime(entry.t)
    if (t !== null) item.t = t
    item.level = sanitizeLevel(entry.level, 'info')
    item.code = code
    result.push(item)
  }
  return result
}

function sanitizeCode(value) {
  if (typeof value !== 'string') return null
  const code = value.trim()
  return CODE_PATTERN.test(code) ? code : null
}

function sanitizeLevel(value, fallback) {
  if (typeof value !== 'string') return fallback
  const level = value.trim().toLowerCase()
  return LEVELS.includes(level) ? level : fallback
}

function sanitizeCount(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback
  return Math.min(MAX_COUNT_VALUE, Math.max(0, Math.trunc(value)))
}

function sanitizeText(value) {
  if (typeof value !== 'string') return null
  const clean = value.replace(CONTROL_CHARS, ' ').trim()
  if (clean === '') return null
  const chars = Array.from(clean)
  return chars.length > MAX_TEXT_LENGTH ? chars.slice(0, MAX_TEXT_LENGTH).join('') : clean
}

function sanitizeIsoTime(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '' || text.length > 40 || !ISO_TIME_PATTERN.test(text)) return null
  return Number.isNaN(Date.parse(text)) ? null : text
}
