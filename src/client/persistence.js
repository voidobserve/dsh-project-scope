'use strict'

const core = require('../core/storage.js')

const SAVERS = {
  selected: core.saveSelected,
  favorites: core.saveFavorites,
  rules: core.saveRules,
  titles: core.saveTitles,
  sessionRules: core.saveSessionRules,
  order: core.saveOrder,
}

function createPersistence(storage) {
  const loaded = core.loadPersisted(storage)
  const blocked = new Set(loaded.blocked || [])
  const issues = (loaded.issues || []).slice()
  const state = {
    storage,
    initial: loaded.data,
    blocked,
    issues,
    available: loaded.available !== false,
  }

  function save(kind, value) {
    const key = core.STORAGE_KEYS[kind]
    if (!key || typeof SAVERS[kind] !== 'function') {
      return { ok: false, code: 'storage.unknown_field', key }
    }
    if (blocked.has(key)) return { ok: false, code: 'storage.blocked', key }
    const result = SAVERS[kind](storage, value)
    if (!result.ok) {
      state.available = false
    }
    return result
  }

  return {
    ...state,
    get issues() { return issues },
    get available() { return state.available },
    issueCount() { return issues.length },
    save,
    clearBlocked() {
      blocked.clear()
      state.available = true
    },
    clearIssues() {
      issues.length = 0
    },
  }
}

module.exports = { createPersistence, SAVERS }
