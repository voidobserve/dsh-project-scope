'use strict'

/**
 * Path handling that preserves the separator style of the caller. Keys stay
 * lowercased because the plugin has always stored Windows-style paths that way,
 * and existing localStorage data must keep matching after an upgrade.
 */

function normalizePath(value) {
  const raw = String(value === undefined || value === null ? '' : value)
  if (raw === '') return ''
  if (/^[A-Za-z]:[\\/]*$/.test(raw)) return raw.slice(0, 2) + '\\'
  if (/^[\\/]+$/.test(raw)) return raw[0] === '\\' ? '\\' : '/'
  const trimmed = raw.replace(/[\\/]+$/, '')
  return trimmed === '' ? raw[0] : trimmed
}

function parsePath(value) {
  const normalized = normalizePath(value)
  if (/^[A-Za-z]:/.test(normalized)) {
    const rest = normalized.slice(2).replace(/^[\\/]+/, '')
    return { prefix: normalized.slice(0, 2), sep: '\\', parts: rest === '' ? [] : rest.split(/[\\/]+/) }
  }
  if (normalized.startsWith('\\\\')) {
    const rest = normalized.slice(2)
    return { prefix: '\\\\', sep: '\\', parts: rest === '' ? [] : rest.split(/[\\/]+/).filter(Boolean) }
  }
  if (normalized.startsWith('/')) {
    const rest = normalized.slice(1)
    return { prefix: '/', sep: '/', parts: rest === '' ? [] : rest.split(/[\\/]+/).filter(Boolean) }
  }
  return {
    prefix: '',
    sep: normalized.includes('\\') ? '\\' : '/',
    parts: normalized === '' ? [] : normalized.split(/[\\/]+/).filter(Boolean),
  }
}

function formatPath({ prefix, sep, parts }) {
  if (prefix === '/') return '/' + parts.join('/')
  if (prefix === '\\\\') return '\\\\' + parts.join('\\')
  if (/^[A-Za-z]:$/.test(prefix)) return parts.length === 0 ? prefix + '\\' : prefix + '\\' + parts.join('\\')
  return parts.join(sep)
}

function pathKey(value) {
  return normalizePath(value).toLowerCase()
}

function baseName(value) {
  const parsed = parsePath(value)
  if (parsed.parts.length === 0) return parsed.prefix
  return parsed.parts[parsed.parts.length - 1]
}

function shortPath(value) {
  const parsed = parsePath(value)
  if (/^[A-Za-z]:$/.test(parsed.prefix)) {
    if (parsed.parts.length <= 1) return normalizePath(value)
    return parsed.parts.slice(-2).join('\\')
  }
  if (parsed.prefix === '/' && parsed.parts.length <= 2) return normalizePath(value)
  if (parsed.prefix === '\\\\' && parsed.parts.length <= 2) return normalizePath(value)
  if (parsed.parts.length <= 2) return normalizePath(value)
  return parsed.parts.slice(-2).join(parsed.sep)
}

// A tree under a `code` segment belongs to the folder above it; a `project-*`
// folder belongs to its parent. Nothing else is inferred from ancestry, so a
// container folder such as D:\project never swallows the projects below it.
function guessRoot(value) {
  const parsed = parsePath(value)
  for (let index = parsed.parts.length - 1; index > 0; index -= 1) {
    if (parsed.parts[index].toLowerCase() === 'code') {
      return formatPath({ ...parsed, parts: parsed.parts.slice(0, index) })
    }
  }
  const name = parsed.parts[parsed.parts.length - 1] || ''
  if (/^project[-_]/i.test(name) && parsed.parts.length > 1) {
    const parentParts = parsed.parts.slice(0, -1)
    if (!(parsed.prefix !== '' && parentParts.length === 0)) {
      return formatPath({ ...parsed, parts: parentParts })
    }
  }
  return normalizePath(value)
}

// An explicit rule wins for the exact path; otherwise the guessed root is
// looked up once more, so a rule on <project> also covers new folders that
// guess into it later.
function resolveRoot(value, rules) {
  const path = normalizePath(value)
  const map = rules && typeof rules === 'object' ? rules : {}
  const direct = map[path.toLowerCase()]
  if (typeof direct === 'string' && direct !== '') return normalizePath(direct)
  const guessed = guessRoot(path)
  const inherited = map[guessed.toLowerCase()]
  return typeof inherited === 'string' && inherited !== '' ? normalizePath(inherited) : guessed
}

function isDefaultWorkspace(project) {
  if (!project) return false
  const path = normalizePath(project.path)
  const title = String(project.title || '')
  return title === 'default-workspace' || /(^|[\\/])default-workspace$/i.test(path)
}

module.exports = {
  normalizePath,
  pathKey,
  baseName,
  shortPath,
  guessRoot,
  resolveRoot,
  isDefaultWorkspace,
}
