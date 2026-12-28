'use strict'

const { DIAGNOSTICS_SCHEMA, DSH_RANGE, VERSION } = require('./version.js')

const LEVELS = new Set(['info', 'warn', 'error'])
const EMPTY_CAPABILITIES = {
  search: false,
  addProject: false,
  editProject: false,
  revealFolder: false,
  accessHooks: false,
  statusHook: false,
  portal: false,
}

function aggregateIssues(events) {
  const byCode = new Map()
  for (const event of events) {
    if (event.level === 'info') continue
    const existing = byCode.get(event.code)
    if (existing === undefined) {
      byCode.set(event.code, { code: event.code, level: event.level, count: 1, lastAt: event.t })
    } else {
      existing.count += 1
      existing.lastAt = event.t
      if (event.level === 'error') existing.level = 'error'
    }
  }
  return [...byCode.values()].sort((a, b) => String(b.lastAt).localeCompare(String(a.lastAt))).slice(0, 20)
}

/**
 * Small in-memory diagnostics store shared by the client UI and the bridge.
 * Events hold stable codes only; paths, titles and session IDs never enter it.
 */
function createDiagnosticsStore(options = {}) {
  const version = options.version || VERSION
  const enginesDsh = options.enginesDsh || DSH_RANGE
  const now = typeof options.now === 'function' ? options.now : () => Date.now()
  const maxEvents = options.maxEvents || 100
  const listeners = new Set()
  let state = {
    rev: 0,
    lifecycle: { applyStarted: false, slotRegistered: false, mounted: false, capabilities: { ...EMPTY_CAPABILITIES } },
    info: { dshVersion: null, enginesDsh },
    storage: { available: true, counts: null, issues: 0 },
    events: [],
  }

  const emit = () => {
    state = { ...state, rev: state.rev + 1 }
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {
        // A broken listener must never break a diagnostic write.
      }
    }
  }

  const iso = () => new Date(now()).toISOString()

  return {
    getSnapshot: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    record(code, level = 'info') {
      if (typeof code !== 'string' || code === '') return
      const safeLevel = LEVELS.has(level) ? level : 'warn'
      const events = state.events.concat({ t: iso(), level: safeLevel, code: code.slice(0, 120) })
      state = { ...state, events: events.slice(-maxEvents) }
      emit()
    },
    setLifecycle(patch) {
      if (!patch || typeof patch !== 'object') return
      const next = { ...state.lifecycle, ...patch }
      if (patch.capabilities && typeof patch.capabilities === 'object') {
        next.capabilities = { ...state.lifecycle.capabilities, ...patch.capabilities }
      }
      state = { ...state, lifecycle: next }
      emit()
    },
    setInfo(patch) {
      if (!patch || typeof patch !== 'object') return
      state = { ...state, info: { ...state.info, ...patch } }
      emit()
    },
    setStorage(patch) {
      if (!patch || typeof patch !== 'object') return
      state = { ...state, storage: { ...state.storage, ...patch } }
      emit()
    },
    report() {
      const lifecycle = state.lifecycle
      return {
        schema: DIAGNOSTICS_SCHEMA,
        generatedAt: iso(),
        plugin: { version },
        dsh: {
          version: state.info.dshVersion || null,
          enginesDsh: state.info.enginesDsh || enginesDsh,
        },
        client: {
          applyStarted: lifecycle.applyStarted === true,
          slotRegistered: lifecycle.slotRegistered === true,
          mounted: lifecycle.mounted === true,
          capabilities: { ...EMPTY_CAPABILITIES, ...lifecycle.capabilities },
        },
        storage: {
          available: state.storage.available !== false,
          counts: state.storage.counts || {
            favorites: 0,
            rules: 0,
            titles: 0,
            sessionRules: 0,
            projectOrder: 0,
            sessionOrders: 0,
          },
          issues: Number(state.storage.issues) || 0,
        },
        issues: aggregateIssues(state.events),
        recent: state.events.slice(-20).map((event) => ({ ...event })),
      }
    },
  }
}

module.exports = { createDiagnosticsStore, aggregateIssues, EMPTY_CAPABILITIES }
