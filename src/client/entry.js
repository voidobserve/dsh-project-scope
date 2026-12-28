'use strict'

const React = require('react')
const h = React.createElement
const { ProjectScope } = require('./ui/sidebar.js')
const { createDiagnosticsStore } = require('../core/diagnostics.js')
const { inspectCoreServices, safeGet } = require('./capabilities.js')
const { VERSION, DSH_RANGE } = require('../core/version.js')
const { en, zh } = require('./i18n/index.js')

const NS = 'projectScope'
const inject = ['slots', 'locale', 'sessions', 'workspaces', 'uiWorkspace', 'connection', 'remoteAccess']

function apply(ctx) {
  const diagnostics = createDiagnosticsStore({ version: VERSION, enginesDsh: DSH_RANGE })
  diagnostics.setLifecycle({ applyStarted: true })
  diagnostics.record('apply.started', 'info')

  const services = {
    sessions: safeGet(ctx, 'sessions'),
    workspaces: safeGet(ctx, 'workspaces'),
    uiWorkspace: safeGet(ctx, 'uiWorkspace'),
  }
  const readiness = inspectCoreServices(services)
  if (!readiness.ok) {
    diagnostics.record('capabilities.missing', 'error')
    try {
      console.error('[project-scope] required DSH services are missing; leaving the built-in sidebar in place:', readiness.missing.join(', '))
    } catch {
      // Logging is not available in every host.
    }
    return
  }

  ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'project-scope: dictionaries')
  ctx.slots.inject('sidebar.workspaces', () => {
    try {
      const dispose = ctx.slots.register(
        { name: 'sidebar.workspaces', id: 'project-scope', priority: -1 },
        (slotProps) => {
          const t = ctx.locale.bind(NS)
          return h(ProjectScope, { ...slotProps, ctx, t, diagnostics })
        },
      )
      diagnostics.setLifecycle({ slotRegistered: true })
      diagnostics.record('slot.registered', 'info')
      return dispose
    } catch (error) {
      diagnostics.record('slot.register_failed', 'error')
      try {
        console.error('[project-scope] could not occupy sidebar.workspaces:', error)
      } catch {
        // ignore
      }
      return () => {}
    }
  })
}

module.exports = { inject, apply }
