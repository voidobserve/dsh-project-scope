// Pure assembly of the read-only doctor report. The report carries only
// versions, flags, age/count values, and event codes; paths, project names,
// session titles, and identifiers are never added here.

import { zeroCapabilities, zeroStorageCounts } from './snapshot.mjs'

/** A snapshot older than this is retained for inspection but no longer "connected". */
export const STALE_AFTER_MS = 5 * 60 * 1000

// Mirrors src/core/compat.js on the client: the supported line is 0.4.x and a
// version without a major.minor.patch prefix is unknown rather than unsupported.
const DSH_VERSION_PATTERN = /^(\d+)\.(\d+)\./

/**
 * Parse the supported part of a DSH version string.
 * @param {unknown} value - runtime version text.
 * @returns {{ major: number, minor: number } | null} null when unparseable.
 */
export function parseDshVersion(value) {
  if (typeof value !== 'string') return null
  const match = DSH_VERSION_PATTERN.exec(value.trim())
  if (match === null) return null
  return { major: Number(match[1]), minor: Number(match[2]) }
}

/**
 * Whether a DSH version is inside the supported 0.4.x line.
 * @param {unknown} value - runtime version text.
 * @returns {boolean | null} null when the version cannot be parsed.
 */
export function isSupportedDshVersion(value) {
  const parsed = parseDshVersion(value)
  if (parsed === null) return null
  return parsed.major === 0 && parsed.minor === 4
}

/**
 * Build the doctor result from Host state plus the latest sanitized snapshot.
 * @param {object} input - plugin, DSH, host, snapshot, and clock facts.
 * @returns {object} model-facing report, without the recent list when omitted.
 */
export function buildDoctorReport({ plugin, dshVersion, host, latest, now, includeRecent = true }) {
  const supported = isSupportedDshVersion(dshVersion)
  const snapshot = latest?.snapshot ?? null

  let ageMs = null
  let stale = false
  if (snapshot !== null) {
    const receivedAt = Date.parse(latest.receivedAt)
    if (Number.isFinite(receivedAt)) {
      ageMs = Math.max(0, Math.trunc(now - receivedAt))
      stale = ageMs > STALE_AFTER_MS
    } else {
      stale = true
    }
  }
  const connected = snapshot !== null && !stale
  const client = {
    connected,
    mounted: snapshot !== null ? snapshot.client.mounted : false,
    ageMs,
    stale,
    capabilities: snapshot !== null ? { ...snapshot.client.capabilities } : zeroCapabilities(),
    slotRegistered: snapshot !== null ? snapshot.client.slotRegistered : false,
    applyStarted: snapshot !== null ? snapshot.client.applyStarted : false,
  }
  const storage = snapshot !== null
    ? {
        available: snapshot.storage.available,
        counts: { ...snapshot.storage.counts },
        issues: snapshot.storage.issues,
      }
    : { available: false, counts: zeroStorageCounts(), issues: 0 }
  const issues = snapshot !== null ? snapshot.issues.map((issue) => ({ ...issue })) : []
  const recent = snapshot !== null ? snapshot.recent.map((entry) => ({ ...entry })) : []

  let status
  if (supported === false) status = 'incompatible'
  else if (!connected) status = 'not_connected'
  else if (!client.mounted || issues.length > 0 || storage.issues > 0) status = 'degraded'
  else status = 'ok'

  const report = {
    status,
    plugin: { version: plugin?.version ?? null },
    dsh: { version: dshVersion ?? null, enginesDsh: plugin?.enginesDsh ?? null, supported },
    host: { tools: host?.tools === true, bridge: host?.bridge === true },
    client,
    storage,
    issues,
  }
  // Omit rather than empty the list: an empty recent array would read as
  // "no recent events" even when events exist.
  if (includeRecent) report.recent = recent
  return report
}
