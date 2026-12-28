// Client-to-Host diagnostics bridge tests. Pure in-memory: a fake Connection
// invokes the real Host RPC handler without DSH, WebServer, or network access.

import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

import {
  BRIDGE_CHANNEL,
  BRIDGE_ERRORS,
  BRIDGE_INFO_ENDPOINT,
  BRIDGE_SNAPSHOT_ENDPOINT,
  createBridgeHandler,
} from '../../src/host/bridge.mjs'
import { createHostState } from '../../src/host/index.mjs'
import { SNAPSHOT_SCHEMA } from '../../src/host/snapshot.mjs'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const clientBridge = require(path.join(root, 'src', 'client', 'bridge.js'))
const version = require(path.join(root, 'src', 'core', 'version.js'))
const PLUGIN_VERSION = require(path.join(root, 'package.json')).version

const T0_TEXT = '2026-12-01T12:00:00.000Z'
const T0 = Date.parse(T0_TEXT)

function snapshot(overrides = {}) {
  return {
    schema: SNAPSHOT_SCHEMA,
    generatedAt: T0_TEXT,
    plugin: { version: PLUGIN_VERSION },
    dsh: { version: '0.4.0-rc.1', enginesDsh: '^0.4.0-rc.1' },
    client: {
      applyStarted: true,
      slotRegistered: true,
      mounted: true,
      capabilities: { search: true },
    },
    storage: { available: true, counts: {}, issues: 0 },
    issues: [],
    recent: [],
    ...overrides,
  }
}

function createRealHost() {
  const state = createHostState({
    pluginVersion: PLUGIN_VERSION,
    enginesDsh: '^0.4.0-rc.1',
    dshVersion: '0.4.0-rc.1',
    now: () => T0,
  })
  const handler = createBridgeHandler(state)
  const calls = []
  const connection = {
    rpc: {
      async call(channel, endpoint, payload, signal) {
        calls.push({ channel, endpoint, payload, signal })
        return handler(endpoint, payload, signal ?? new AbortController().signal, {
          principal: { kind: 'owner' },
        })
      },
    },
  }
  return { state, connection, calls }
}

test('client and Host agree on the diagnostics RPC channel and endpoints', () => {
  assert.equal(BRIDGE_CHANNEL, '/project-scope')
  assert.equal(version.BRIDGE_CHANNEL, BRIDGE_CHANNEL)
  assert.equal(version.BRIDGE_INFO_ENDPOINT, BRIDGE_INFO_ENDPOINT)
  assert.equal(version.BRIDGE_SNAPSHOT_ENDPOINT, BRIDGE_SNAPSHOT_ENDPOINT)
})

test('hasRpc requires the Connection client RPC surface', () => {
  assert.equal(clientBridge.hasRpc(null), false)
  assert.equal(clientBridge.hasRpc({}), false)
  assert.equal(clientBridge.hasRpc({ rpc: {} }), false)
  assert.equal(clientBridge.hasRpc({ rpc: { call: 'nope' } }), false)
  assert.equal(clientBridge.hasRpc({ rpc: { call() {} } }), true)
})

test('fetchHostInfo returns Host facts through Connection RPC', async () => {
  const { connection, calls } = createRealHost()
  const info = await clientBridge.fetchHostInfo(connection, new AbortController().signal)
  assert.deepEqual(info, {
    pluginVersion: PLUGIN_VERSION,
    dshVersion: '0.4.0-rc.1',
    enginesDsh: '^0.4.0-rc.1',
    bridge: 'ready',
  })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].channel, BRIDGE_CHANNEL)
  assert.equal(calls[0].endpoint, BRIDGE_INFO_ENDPOINT)
  assert.equal(calls[0].payload, null)
  assert.equal(await clientBridge.fetchHostInfo(undefined), null)
})

test('pushDiagnostics stores one snapshot and maps rejected or failed transports', async () => {
  const { state, connection, calls } = createRealHost()
  const saved = await clientBridge.pushDiagnostics(connection, snapshot())
  assert.deepEqual(saved, { ok: true })
  assert.equal(state.latest.receivedAt, T0_TEXT)
  assert.equal(state.latest.snapshot.generatedAt, T0_TEXT)
  assert.equal(calls[0].channel, BRIDGE_CHANNEL)
  assert.equal(calls[0].endpoint, BRIDGE_SNAPSHOT_ENDPOINT)

  const invalid = await clientBridge.pushDiagnostics(connection, { schema: 'wrong' })
  assert.deepEqual(invalid, { ok: false, reason: 'invalid' })
  assert.equal(state.latest.snapshot.schema, SNAPSHOT_SCHEMA)
  assert.equal(calls[1].endpoint, BRIDGE_SNAPSHOT_ENDPOINT)

  const forbidden = { rpc: { call: async () => ({ ok: false, error: { code: BRIDGE_ERRORS.forbidden } }) } }
  assert.deepEqual(await clientBridge.pushDiagnostics(forbidden, snapshot()), { ok: false, reason: 'forbidden' })

  const unauthorized = { rpc: { call: async () => { throw new Error('transport failure: HTTP 401') } } }
  assert.deepEqual(await clientBridge.pushDiagnostics(unauthorized, snapshot()), { ok: false, reason: 'http_401' })

  const offline = { rpc: { call: async () => { throw new Error('offline') } } }
  assert.deepEqual(await clientBridge.pushDiagnostics(offline, snapshot()), { ok: false, reason: 'transport' })

  assert.deepEqual(await clientBridge.pushDiagnostics(null, snapshot()), { ok: false, reason: 'unavailable' })
})
