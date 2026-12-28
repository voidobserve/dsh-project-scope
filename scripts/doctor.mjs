// Maintainer/AI pre-flight: release checks plus environment facts. No network
// access and no mutation. The live in-DSH check is the project_scope_doctor tool.

import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { packageRoot } from './build.mjs'
import { runReleaseChecks } from './check-release.mjs'

const require = createRequire(import.meta.url)
const { isSupportedDshVersion } = require('../src/core/compat.js')

function detectInstalledDshVersion() {
  const roots = []
  if (process.env.DSH_INSTALL_DIR) roots.push(process.env.DSH_INSTALL_DIR)
  if (process.env.DSH_PROFILE_DIR) roots.push(path.join(process.env.DSH_PROFILE_DIR, 'node_modules', '@deepseek-ai', 'dsh'))
  for (const root of roots) {
    const manifest = path.join(root, 'package.json')
    try {
      if (!fs.existsSync(manifest)) continue
      const data = JSON.parse(fs.readFileSync(manifest, 'utf8'))
      if (data && typeof data.version === 'string') return { version: data.version, source: 'DSH_INSTALL_DIR' }
    } catch {
      // keep looking; an unreadable install is reported as unknown, not fatal
    }
  }
  return { version: null, source: null }
}

export function runDoctor() {
  const release = runReleaseChecks()
  const installed = detectInstalledDshVersion()
  const support = installed.version === null ? null : isSupportedDshVersion(installed.version)
  const environment = {
    pluginVersion: release.version,
    node: process.version,
    platform: process.platform + '/' + process.arch,
    dshVersion: installed.version,
    dshVersionSource: installed.source,
    dshSupported: support,
  }
  const checks = release.checks.slice()
  if (installed.version !== null) {
    checks.push({
      id: `installed DSH ${installed.version} is in the declared 0.4 line`,
      ok: support !== false,
      detail: support === true ? 'supported' : support === false ? 'outside support range; re-test before widening engines.dsh' : 'unparsed version',
    })
  }
  return { ok: checks.every((check) => check.ok), checks, environment }
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const result = runDoctor()
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(result, null, 2))
  } else {
    console.log('Project Scope doctor')
    console.log('  plugin: v' + result.environment.pluginVersion)
    console.log('  node:   ' + result.environment.node + ' (' + result.environment.platform + ')')
    console.log('  dsh:    ' + (result.environment.dshVersion || 'not detected (set DSH_INSTALL_DIR to check)'))
    console.log('')
    for (const check of result.checks) {
      console.log((check.ok ? 'PASS  ' : 'FAIL  ') + check.id + (check.detail ? ' -> ' + check.detail : ''))
    }
    console.log('')
    console.log(result.ok ? 'Doctor: OK. Live client state: run the project_scope_doctor tool inside DSH after opening the page.' : 'Doctor: issues found.')
  }
  if (!result.ok) process.exit(1)
}
