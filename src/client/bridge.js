'use strict'

const { BRIDGE_PATH, BRIDGE_HEADER } = require('../core/version.js')

function requestHeaders(extra) {
  return Object.assign({ [BRIDGE_HEADER]: '1' }, extra || {})
}

async function fetchHostInfo() {
  if (typeof fetch !== 'function') return null
  try {
    const response = await fetch(BRIDGE_PATH, { cache: 'no-store', headers: requestHeaders() })
    if (!response || !response.ok) return null
    const data = await response.json()
    if (!data || typeof data !== 'object') return null
    return data
  } catch {
    return null
  }
}

function pushDiagnostics(report) {
  if (typeof fetch !== 'function') return Promise.resolve(false)
  try {
    return fetch(BRIDGE_PATH, {
      method: 'POST',
      cache: 'no-store',
      headers: requestHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(report),
    }).then((response) => Boolean(response && response.ok)).catch(() => false)
  } catch {
    return Promise.resolve(false)
  }
}

module.exports = { fetchHostInfo, pushDiagnostics }
