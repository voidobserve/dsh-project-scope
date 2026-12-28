// Read-only HTTP bridge between the plugin's browser page and Host memory.
// GET returns Host/plugin facts; POST replaces one in-memory diagnostics
// snapshot. Nothing is written to disk, sessions, or any external service.

import { sanitizeSnapshot, SnapshotError } from './snapshot.mjs'
import { errorMessage } from './util.mjs'

export const BRIDGE_PATH = '/api/plugins/dsh-project-scope/bridge'
export const BRIDGE_HEADER = 'x-dsh-project-scope'
export const BRIDGE_HEADER_VALUE = '1'
export const MAX_SNAPSHOT_BYTES = 64 * 1024

const JSON_HEADERS = Object.freeze({
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
})
const noop = () => {}

class BridgeHttpError extends Error {
  constructor(status, code, message, headers) {
    super(message)
    this.name = 'BridgeHttpError'
    this.status = status
    this.code = code
    this.headers = headers
  }
}

/**
 * Build the exact webServer route registration for the bridge. A handler route
 * is required because resource routes only admit GET and HEAD; auth stays
 * omitted so DSH's default authenticated admission applies.
 * @param {object} state - shared Host state (see registerHost).
 * @returns {object} a WebRoute for webServer.register().
 */
export function createBridgeRoute(state) {
  return {
    kind: 'exact',
    path: BRIDGE_PATH,
    handler: createBridgeHandler(state),
  }
}

/**
 * Create the Node request handler for the bridge.
 * @param {object} state - shared Host state (see registerHost).
 * @returns {(req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => Promise<void>}
 */
export function createBridgeHandler(state) {
  return async function handleBridgeRequest(req, res) {
    try {
      // The custom header is the CSRF guard: a cross-site page cannot add it
      // without a preflight, which this route intentionally does not answer.
      if (req.headers?.[BRIDGE_HEADER] !== BRIDGE_HEADER_VALUE) {
        sendJson(res, 403, {
          error: 'forbidden',
          message: `missing ${BRIDGE_HEADER}: ${BRIDGE_HEADER_VALUE} request header`,
        })
        return
      }
      const method = typeof req.method === 'string' ? req.method.toUpperCase() : ''
      if (method === 'GET') {
        sendJson(res, 200, getBridgeInfo(state))
        return
      }
      if (method === 'POST') {
        await handlePost(req, res, state)
        return
      }
      sendJson(res, 405, { error: 'method_not_allowed', message: 'only GET and POST are supported' }, {
        allow: 'GET, POST',
      })
    } catch (error) {
      handleFailure(error, res)
    }
  }
}

/** Facts the page reads before and while pushing diagnostics. */
export function getBridgeInfo(state) {
  return {
    pluginVersion: state.plugin?.version ?? null,
    dshVersion: state.dshVersion ?? null,
    enginesDsh: state.plugin?.enginesDsh ?? null,
    bridge: 'ready',
  }
}

async function handlePost(req, res, state) {
  const declaredLength = contentLengthOf(req)
  if (declaredLength !== null && declaredLength > MAX_SNAPSHOT_BYTES) {
    drainRequest(req)
    sendJson(res, 413, {
      error: 'payload_too_large',
      message: `snapshot exceeds ${MAX_SNAPSHOT_BYTES} bytes`,
    }, { connection: 'close' })
    return
  }
  const text = await readBody(req, MAX_SNAPSHOT_BYTES)
  let parsed
  try {
    parsed = JSON.parse(stripBom(text))
  } catch {
    sendJson(res, 400, { error: 'invalid_json', message: 'request body must be valid JSON' })
    return
  }
  let snapshot
  try {
    snapshot = sanitizeSnapshot(parsed)
  } catch (error) {
    if (error instanceof SnapshotError) {
      sendJson(res, 400, { error: 'invalid_snapshot', message: error.message })
      return
    }
    throw error
  }
  const receivedAt = new Date(state.now()).toISOString()
  state.latest = { receivedAt, snapshot }
  sendJson(res, 200, { ok: true, receivedAt })
}

function sendJson(res, status, payload, extraHeaders) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    ...JSON_HEADERS,
    'content-length': String(Buffer.byteLength(body)),
    ...extraHeaders,
  })
  res.end(body)
}

function handleFailure(error, res) {
  try {
    if (res.headersSent === true || res.writableEnded === true) {
      if (typeof res.destroy === 'function') res.destroy()
      return
    }
    if (error instanceof BridgeHttpError) {
      sendJson(res, error.status, { error: error.code, message: error.message }, error.headers)
      return
    }
    console.warn(`[dsh-project-scope] bridge request failed: ${errorMessage(error)}`)
    sendJson(res, 500, { error: 'internal_error', message: 'bridge request could not be processed' })
  } catch (secondary) {
    console.warn(`[dsh-project-scope] bridge response failed: ${errorMessage(secondary)}`)
    try {
      if (typeof res.destroy === 'function') res.destroy()
    } catch {
      // The socket is already unusable; nothing further to release here.
    }
  }
}

function contentLengthOf(req) {
  const raw = req.headers?.['content-length']
  if (typeof raw !== 'string' || !/^\d+$/.test(raw)) return null
  const value = Number(raw)
  return Number.isSafeInteger(value) ? value : null
}

function stripBom(text) {
  return text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text
}

function drainRequest(req) {
  if (typeof req.on === 'function') req.on('error', noop)
  if (typeof req.resume === 'function') req.resume()
}

/**
 * Read the request body with a hard byte cap. Rejects with BridgeHttpError so
 * the handler can answer 413/400 after the stream is drained without crashing
 * on a late transport error.
 */
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const onData = (chunk) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      size += buffer.length
      if (size > limit) {
        finish(new BridgeHttpError(413, 'payload_too_large', `snapshot exceeds ${limit} bytes`, {
          connection: 'close',
        }), true)
        return
      }
      chunks.push(buffer)
    }
    const onEnd = () => finish(null)
    const onError = () => finish(new BridgeHttpError(400, 'invalid_request', 'request body could not be read'))
    const onAborted = () => finish(new BridgeHttpError(400, 'invalid_request', 'request was aborted'))
    const finish = (error, shouldDrain = false) => {
      if (settled) return
      settled = true
      req.removeListener('data', onData)
      req.removeListener('end', onEnd)
      req.removeListener('aborted', onAborted)
      req.removeListener('error', onError)
      // A request that errors again after we answered must not surface as an
      // uncaught 'error' event on the stream.
      req.on('error', noop)
      if (shouldDrain) drainRequest(req)
      if (error !== null) reject(error)
      else resolve(Buffer.concat(chunks, size).toString('utf8'))
    }
    req.on('data', onData)
    req.on('end', onEnd)
    req.on('error', onError)
    req.on('aborted', onAborted)
  })
}
