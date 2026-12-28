'use strict'

const REQUIRED_SESSION_METHODS = ['list']
const REQUIRED_WORKSPACE_METHODS = ['list']
const REQUIRED_UI_METHODS = [
  'openSession', 'openWorkspace', 'pinSession', 'unpinSession',
  'archiveSession', 'unarchiveSession', 'forkSession',
]

function safeGet(ctx, name) {
  if (!ctx || typeof ctx.get !== 'function') return undefined
  try {
    return ctx.get(name)
  } catch {
    return undefined
  }
}

function hasStore(value) {
  return Boolean(value && typeof value.getSnapshot === 'function' && typeof value.subscribe === 'function')
}

function inspectCoreServices(services) {
  const missing = []
  if (!hasStore(services.sessions && services.sessions.list)) missing.push('sessions.list')
  if (!hasStore(services.workspaces && services.workspaces.list)) missing.push('workspaces.list')
  if (!services.uiWorkspace || typeof services.uiWorkspace !== 'object') {
    missing.push('uiWorkspace')
  } else {
    for (const method of REQUIRED_UI_METHODS) {
      if (typeof services.uiWorkspace[method] !== 'function') missing.push('uiWorkspace.' + method)
    }
  }
  return { ok: missing.length === 0, missing }
}

function resolveDesktopFiles(ctx) {
  const candidates = []
  candidates.push(safeGet(ctx, 'remote:desktopFiles'))
  candidates.push(safeGet(ctx, 'remote.desktopFiles'))
  try {
    const remote = safeGet(ctx, 'remote')
    if (remote && remote.desktopFiles) candidates.push(remote.desktopFiles)
  } catch {
    // Reading an un-injected associated service can throw; the fallback simply stays hidden.
  }
  return candidates.find((candidate) => candidate && typeof candidate.canOpen === 'function')
}

function clientCapabilities({ services, props, desktopFiles }) {
  const sessions = services.sessions || {}
  const workspaces = services.workspaces || {}
  const uiWorkspace = services.uiWorkspace || {}
  return {
    search: typeof sessions.searchStream === 'function',
    addProject: typeof uiWorkspace.pickDirectory === 'function' && typeof workspaces.create === 'function',
    editProject: typeof uiWorkspace.editProject === 'function',
    revealFolder: Boolean(desktopFiles && typeof desktopFiles.open === 'function'),
    accessHooks: Boolean(
      (props && (
        typeof props.useSessionAccess === 'function'
        || typeof props.useWorkspaceAccess === 'function'
        || typeof props.useRemoteAccess === 'function'
      ))
      || (services && services.remoteAccess && typeof services.remoteAccess.source === 'function'),
    ),
    statusHook: Boolean(props && typeof props.useSessionStatus === 'function'),
    portal: Boolean(props && typeof props.useDocumentPortal === 'function'),
  }
}

module.exports = {
  REQUIRED_SESSION_METHODS,
  REQUIRED_WORKSPACE_METHODS,
  REQUIRED_UI_METHODS,
  safeGet,
  hasStore,
  inspectCoreServices,
  resolveDesktopFiles,
  clientCapabilities,
}
