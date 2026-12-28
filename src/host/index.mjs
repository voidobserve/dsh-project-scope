// Host entry wiring: one in-memory state object shared by the optional
// Connection RPC bridge and the optional tools registration. Both children are
// injected lazily, so the plugin loads even when either service is absent.

import { BRIDGE_CHANNEL, createBridgeHandler } from './bridge.mjs'
import { detectDshVersion, readPluginManifest } from './manifest.mjs'
import { createDoctorTool, DOCTOR_TOOL_NAME } from './tool.mjs'
import { errorMessage } from './util.mjs'

const VERSION_MAX_LENGTH = 120

/**
 * Create the Host state shared by the bridge handler and the doctor tool.
 * @param {object} input - plugin/dsh versions and a millisecond clock.
 * @returns {object} mutable state; `latest` holds only the most recent snapshot.
 */
export function createHostState({ pluginVersion, enginesDsh, dshVersion, now = Date.now } = {}) {
  return {
    plugin: { version: pluginVersion ?? null, enginesDsh: enginesDsh ?? null },
    dshVersion: dshVersion ?? null,
    host: { tools: false, bridge: false },
    latest: null,
    now,
  }
}

/**
 * Register the Host bridge and doctor tool on a Cordis context.
 * @param {object} ctx - plugin context (Cordis compatible).
 * @param {{ now?: () => number, dshVersion?: string | null }} [options] - clock and version override for tests.
 * @returns {object} the Host state; callers should not expose it to users.
 */
export function registerHost(ctx, options = {}) {
  const manifest = readPluginManifest()
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const dshVersion = Object.hasOwn(options, 'dshVersion')
    ? normalizeVersion(options.dshVersion)
    : detectDshVersion(ctx)
  const state = createHostState({
    pluginVersion: manifest.version,
    enginesDsh: manifest.enginesDsh,
    dshVersion,
    now,
  })

  // Connection owns the authenticated browser transport; WebServer is required
  // by its channel registration. Both are injected together so the handler is
  // only published when the carrier can actually serve it.
  ctx.inject(['connection', 'webServer'], (scope) => {
    let dispose
    try {
      dispose = scope.connection.rpc.handle(BRIDGE_CHANNEL, createBridgeHandler(state))
    } catch (error) {
      state.host.bridge = false
      warn(ctx, `[dsh-project-scope] could not register the diagnostics bridge: ${errorMessage(error)}`)
      return undefined
    }
    state.host.bridge = true
    return () => {
      state.host.bridge = false
      release(dispose, ctx, 'diagnostics bridge')
    }
  })

  ctx.inject(['tools'], (toolCtx) => {
    let dispose
    try {
      dispose = toolCtx.tools.register(createDoctorTool(state))
    } catch (error) {
      state.host.tools = false
      warn(ctx, `[dsh-project-scope] could not register ${DOCTOR_TOOL_NAME}: ${errorMessage(error)}`)
      return undefined
    }
    state.host.tools = true
    return () => {
      state.host.tools = false
      release(dispose, ctx, DOCTOR_TOOL_NAME)
    }
  })

  return state
}

function normalizeVersion(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '') return null
  return text.length > VERSION_MAX_LENGTH ? text.slice(0, VERSION_MAX_LENGTH) : text
}

function release(dispose, ctx, label) {
  if (typeof dispose !== 'function') return
  try {
    const result = dispose()
    if (result !== null && result !== undefined && typeof result.then === 'function') {
      result.catch((error) => warn(ctx, `[dsh-project-scope] ${label} cleanup failed: ${errorMessage(error)}`))
    }
  } catch (error) {
    warn(ctx, `[dsh-project-scope] ${label} cleanup failed: ${errorMessage(error)}`)
  }
}

function warn(ctx, message) {
  try {
    if (ctx !== null && typeof ctx === 'object' && typeof ctx.logger?.warn === 'function') {
      ctx.logger.warn(message)
      return
    }
  } catch {
    // Logging is best-effort; fall back to the console below.
  }
  console.warn(message)
}
