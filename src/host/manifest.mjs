// Reads the plugin manifest (version and engines.dsh) and detects the running
// DSH version without importing DSH packages. Missing facts become null; a
// failed probe is reported by the caller as an unknown version, never guessed.

import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { errorMessage } from './util.mjs'

const PLUGIN_MANIFEST_PATH = fileURLToPath(new URL('../../package.json', import.meta.url))
const VERSION_MAX_LENGTH = 120

// Services that expose the launcher-provided runtime version. profileContext is
// the documented source; pluginManager is probed as a harmless fallback for
// compositions that surface it there.
const RUNTIME_VERSION_FIELDS = [
  ['profileContext', 'runtimeVersion'],
  ['pluginManager', 'runtimeVersion'],
]

/**
 * Read pluginVersion and engines.dsh from this package's manifest.
 * @returns {{ version: string | null, enginesDsh: string | null }}
 */
export function readPluginManifest() {
  try {
    const manifest = JSON.parse(readFileSync(PLUGIN_MANIFEST_PATH, 'utf8'))
    return {
      version: cleanVersion(manifest?.version),
      enginesDsh: cleanVersion(manifest?.engines?.dsh),
    }
  } catch (error) {
    console.warn(`[dsh-project-scope] could not read package.json: ${errorMessage(error)}`)
    return { version: null, enginesDsh: null }
  }
}

/**
 * Detect the running DSH version. Runtime services win; the installed CLI
 * manifest is the fallback, and an unavailable version is reported as null.
 * @param {object | undefined} ctx - Cordis context exposing get(name).
 * @param {{ readInstalled?: () => string | null }} [options] - test seam for the fallback probe.
 * @returns {string | null}
 */
export function detectDshVersion(ctx, options = {}) {
  const readInstalled = typeof options.readInstalled === 'function' ? options.readInstalled : readInstalledDshVersion
  if (ctx !== null && typeof ctx === 'object' && typeof ctx.get === 'function') {
    for (const [service, field] of RUNTIME_VERSION_FIELDS) {
      let value
      try {
        value = ctx.get(service)?.[field]
      } catch {
        value = undefined
      }
      const version = cleanVersion(value)
      if (version !== null) return version
    }
  }
  return cleanVersion(readInstalled())
}

/**
 * Read the installed `@deepseek-ai/dsh` version. DSH_INSTALL_DIR names the
 * running CLI package and wins over module resolution, which could reach an
 * older ancestor copy when the plugin lives in a workspace checkout.
 * @returns {string | null}
 */
export function readInstalledDshVersion() {
  const installDir = process.env.DSH_INSTALL_DIR
  if (typeof installDir === 'string' && installDir.trim() !== '') {
    try {
      const manifest = JSON.parse(readFileSync(join(installDir, 'package.json'), 'utf8'))
      const version = cleanVersion(manifest?.version)
      if (version !== null) return version
    } catch {
      // An unreadable anchor falls through to module resolution below.
    }
  }
  try {
    const require = createRequire(import.meta.url)
    const manifestPath = require.resolve('@deepseek-ai/dsh/package.json')
    const version = cleanVersion(JSON.parse(readFileSync(manifestPath, 'utf8'))?.version)
    if (version !== null) return version
  } catch {
    // The plugin normally lives in the profile, not beside the DSH install.
  }
  return null
}

function cleanVersion(value) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (text === '') return null
  return text.length > VERSION_MAX_LENGTH ? text.slice(0, VERSION_MAX_LENGTH) : text
}
