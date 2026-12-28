// Release hygiene checks that need no dependencies or network. Kept pure so
// both the CLI and doctor.mjs can call the same checks.

import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import { buildClient, packageRoot, clientOut } from './build.mjs'

const require = createRequire(import.meta.url)
const REQUIRED_FILES_ENTRIES = ['index.js', 'client.js', 'src/host', 'cordis.patch.yml', 'locale/*.json', 'docs', 'icon.svg', 'CHANGELOG.md']

function isMain() {
  return process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8'))
}

function filesEntryCovers(files, relative) {
  return files.some((entry) => {
    if (entry === relative) return true
    if (!entry.includes('*') && relative.startsWith(entry.replace(/\/+$/, '') + '/')) return true
    if (entry.includes('*')) {
      const pattern = entry.split('*').map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')
      if (new RegExp('^' + pattern + '$').test(relative)) return true
    }
    return false
  })
}

function patternExists(pattern) {
  if (!pattern.includes('*')) return fs.existsSync(path.join(packageRoot, pattern))
  const dir = path.dirname(pattern)
  const name = path.basename(pattern).replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  const target = path.join(packageRoot, dir)
  if (!fs.existsSync(target)) return false
  return fs.readdirSync(target).some((entry) => new RegExp('^' + name + '$').test(entry))
}

/**
 * Run every release check.
 * @returns {{ok: boolean, checks: {id: string, ok: boolean, detail: string}[], version: string}}
 */
export function runReleaseChecks() {
  const checks = []
  const add = (id, ok, detail = '') => checks.push({ id, ok: Boolean(ok), detail })
  let pkg = {}
  let versionInfo = {}
  try {
    pkg = readJson(path.join(packageRoot, 'package.json'))
  } catch (error) {
    add('package.json readable', false, String(error && error.message))
  }
  try {
    versionInfo = require('../src/core/version.js')
  } catch (error) {
    add('version constants readable', false, String(error && error.message))
  }

  add('package version matches src/core/version.js', pkg.version === versionInfo.VERSION, `${pkg.version || '?'} vs ${versionInfo.VERSION || '?'}`)
  add('engines.dsh matches the tested range', pkg.engines && pkg.engines.dsh === versionInfo.DSH_RANGE, String(pkg.engines && pkg.engines.dsh))
  add('engines.node is declared', Boolean(pkg.engines && pkg.engines.node), String(pkg.engines && pkg.engines.node))
  add('CHANGELOG has the current version', (() => {
    try {
      const changelog = fs.readFileSync(path.join(packageRoot, 'CHANGELOG.md'), 'utf8')
      return changelog.includes('## ' + pkg.version)
    } catch {
      return false
    }
  })(), pkg.version || '?')
  add('README names the current version and DSH line', (() => {
    try {
      const readme = fs.readFileSync(path.join(packageRoot, 'README.md'), 'utf8')
      return readme.includes(pkg.version || '__missing__') && readme.includes('0.4.0-rc.1')
    } catch {
      return false
    }
  })(), '')

  for (const entry of REQUIRED_FILES_ENTRIES) {
    add(`package.json files covers ${entry}`, Array.isArray(pkg.files) && pkg.files.includes(entry), '')
  }
  if (Array.isArray(pkg.files)) {
    for (const entry of pkg.files) {
      add(`package files entry resolves: ${entry}`, patternExists(entry), '')
    }
  }
  add('package files covers src/host/index.mjs', Array.isArray(pkg.files) && filesEntryCovers(pkg.files, 'src/host/index.mjs'), '')

  const requiredPaths = [
    'index.js',
    'client.js',
    'src/client/entry.js',
    'src/host/index.mjs',
    'src/host/tool.mjs',
    'scripts/doctor.mjs',
    'cordis.patch.yml',
    'locale/en.json',
    'locale/zh.json',
    'docs/DETAIL.md',
    'docs/DETAIL.zh.md',
    'docs/COMPATIBILITY.md',
    'docs/ARCHITECTURE.md',
    'docs/MAINTAINER.md',
    'docs/DIAGNOSTICS.md',
    'docs/USER-GUIDE.md',
    'icon.svg',
    'README.md',
    'CHANGELOG.md',
    '.github/workflows/ci.yml',
  ]
  for (const relative of requiredPaths) {
    add(`file exists: ${relative}`, fs.existsSync(path.join(packageRoot, relative)), '')
  }

  try {
    const exportsMap = pkg.exports || {}
    const rootTarget = typeof exportsMap['.'] === 'string' ? exportsMap['.'] : exportsMap['.'] && exportsMap['.'].default
    const clientTarget = typeof exportsMap['./client'] === 'string' ? exportsMap['./client'] : exportsMap['./client'] && exportsMap['./client'].default
    add('exports["."] points to index.js', rootTarget === './index.js' && fs.existsSync(path.join(packageRoot, 'index.js')), String(rootTarget))
    add('exports["./client"] points to client.js', clientTarget === './client.js' && fs.existsSync(path.join(packageRoot, 'client.js')), String(clientTarget))
    add('exports includes locale files', exportsMap['./locale/*.json'] === './locale/*.json', String(exportsMap['./locale/*.json']))
    add('exports includes icon', exportsMap['./icon'] === './icon.svg', String(exportsMap['./icon']))
  } catch (error) {
    add('exports readable', false, String(error && error.message))
  }

  for (const locale of ['en', 'zh']) {
    try {
      const data = readJson(path.join(packageRoot, 'locale', locale + '.json'))
      const meta = data && data.meta
      add(`locale/${locale}.json has title/description/detail`, Boolean(meta && meta.title && meta.description && meta.detail), '')
      if (meta && meta.detail) {
        add(`locale/${locale}.json detail exists`, fs.existsSync(path.join(packageRoot, meta.detail)), String(meta.detail))
      }
    } catch (error) {
      add(`locale/${locale}.json readable`, false, String(error && error.message))
    }
  }

  try {
    const en = require('../src/client/i18n/en.js')
    const zh = require('../src/client/i18n/zh.js')
    const enKeys = Object.keys(en).sort()
    const zhKeys = Object.keys(zh).sort()
    add('i18n dictionaries have the same keys', JSON.stringify(enKeys) === JSON.stringify(zhKeys), `${enKeys.length} vs ${zhKeys.length}`)
    add('i18n dictionaries have no empty values', enKeys.every((key) => typeof en[key] === 'string' && en[key].trim() !== '') && zhKeys.every((key) => typeof zh[key] === 'string' && zh[key].trim() !== ''), '')
  } catch (error) {
    add('i18n dictionaries readable', false, String(error && error.message))
  }

  try {
    const expected = buildClient().code
    const actual = fs.existsSync(clientOut) ? fs.readFileSync(clientOut, 'utf8') : ''
    add('client.js matches the current sources', expected === actual, 'run npm run build')
  } catch (error) {
    add('client build readable', false, String(error && error.message))
  }

  return { ok: checks.every((check) => check.ok), checks, version: pkg.version || '?' }
}

if (isMain()) {
  const result = runReleaseChecks()
  for (const check of result.checks) {
    console.log((check.ok ? 'PASS  ' : 'FAIL  ') + check.id + (check.detail ? ' -> ' + check.detail : ''))
  }
  console.log(`\n${result.checks.filter((check) => check.ok).length}/${result.checks.length} release checks passed for v${result.version}`)
  if (!result.ok) process.exit(1)
}
