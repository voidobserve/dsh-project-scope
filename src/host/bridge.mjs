// Read-only diagnostics bridge between the plugin's browser page and Host
// memory. It rides DSH's authenticated Connection RPC channel (the same
// transport built-in client features use), so the page never calls a custom
// HTTP route. `info` reads Host/plugin facts; `snapshot` replaces one sanitized
// in-memory snapshot. Nothing is written to disk, sessions, or any external
// service.

import { sanitizeSnapshot, SnapshotError } from './snapshot.mjs'

export const BRIDGE_CHANNEL = '/project-scope'
export const BRIDGE_INFO_ENDPOINT = 'info'
export const BRIDGE_SNAPSHOT_ENDPOINT = 'snapshot'

export const BRIDGE_ERRORS = Object.freeze({
  forbidden: 'project-scope/forbidden',
  invalidSnapshot: 'project-scope/invalid-snapshot',
  unknownEndpoint: 'project-scope/unknown-endpoint',
  aborted: 'project-scope/aborted',
})

/**
 * Facts the page reads before and while pushing diagnostics.
 * @param {object} state - shared Host state.
 * @returns {{ pluginVersion: string | null, dshVersion: string | null, enginesDsh: string | null, bridge: string }}
 */
export function getBridgeInfo(state) {
  return {
    pluginVersion: state.plugin?.version ?? null,
    dshVersion: state.dshVersion ?? null,
    enginesDsh: state.plugin?.enginesDsh ?? null,
    bridge: 'ready',
  }
}

function failure(code, message) {
  return { ok: false, error: { code, message, details: {} } }
}

/**
 * Create the RPC handler for the diagnostics channel. The caller registers it
 * with `ctx.connection.rpc.handle()`; Connection then verifies the browser
 * session, admits an owner Peer and binds the channel to the authenticated
 * transport. Only an owner may read Host facts or publish a snapshot.
 * @param {object} state - shared Host state (see registerHost).
 * @returns {(endpoint: string, payload: unknown, signal: AbortSignal | undefined, peer: object) => Promise<object>}
 */
export function createBridgeHandler(state) {
  return async function handleBridgeRpc(endpoint, payload, signal, peer) {
    if (!peer || !peer.principal || peer.principal.kind !== 'owner') {
      return failure(BRIDGE_ERRORS.forbidden, 'owner access required')
    }
    if (endpoint === BRIDGE_INFO_ENDPOINT) {
      return { ok: true, value: getBridgeInfo(state) }
    }
    if (endpoint === BRIDGE_SNAPSHOT_ENDPOINT) {
      if (signal && signal.aborted) return failure(BRIDGE_ERRORS.aborted, 'request was aborted')
      let snapshot
      try {
        snapshot = sanitizeSnapshot(payload)
      } catch (error) {
        if (error instanceof SnapshotError) {
          return failure(BRIDGE_ERRORS.invalidSnapshot, error.message)
        }
        throw error
      }
      const receivedAt = new Date(state.now()).toISOString()
      state.latest = { receivedAt, snapshot }
      return { ok: true, value: { ok: true, receivedAt } }
    }
    return failure(BRIDGE_ERRORS.unknownEndpoint, 'unknown diagnostics endpoint')
  }
}
