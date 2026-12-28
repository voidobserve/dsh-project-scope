'use strict'

const {
  BRIDGE_CHANNEL,
  BRIDGE_INFO_ENDPOINT,
  BRIDGE_SNAPSHOT_ENDPOINT,
} = require('../core/version.js')

function hasRpc(connection) {
  return Boolean(connection && connection.rpc && typeof connection.rpc.call === 'function')
}

// Turn transport errors and rejected RPC results into fixed, token-safe reasons.
// Only these short labels reach the diagnostics ring; no message text is stored.
function transportReason(error) {
  const message = String((error && error.message) || '')
  const status = /\bHTTP (\d{3})\b/.exec(message)
  return status ? 'http_' + status[1] : 'transport'
}

function resultReason(code) {
  if (typeof code !== 'string') return 'rejected'
  if (code.indexOf('forbidden') !== -1) return 'forbidden'
  if (code.indexOf('invalid') !== -1) return 'invalid'
  if (code.indexOf('unknown') !== -1) return 'unknown'
  return 'rejected'
}

async function fetchHostInfo(connection, signal) {
  if (!hasRpc(connection)) return null
  try {
    const result = await connection.rpc.call(BRIDGE_CHANNEL, BRIDGE_INFO_ENDPOINT, null, signal)
    if (!result || result.ok !== true || !result.value || typeof result.value !== 'object') return null
    return result.value
  } catch {
    return null
  }
}

async function pushDiagnostics(connection, report, signal) {
  if (!hasRpc(connection)) return { ok: false, reason: 'unavailable' }
  try {
    const result = await connection.rpc.call(BRIDGE_CHANNEL, BRIDGE_SNAPSHOT_ENDPOINT, report, signal)
    if (result && result.ok === true) return { ok: true }
    return { ok: false, reason: resultReason(result && result.error && result.error.code) }
  } catch (error) {
    return { ok: false, reason: transportReason(error) }
  }
}

module.exports = { hasRpc, fetchHostInfo, pushDiagnostics }
