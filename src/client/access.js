'use strict'

// Endpoint names used by DSH 0.4.0-rc.1 authorization for the operations this
// plugin offers. They are strings (no runtime enum exists) and are kept here so
// the UI and tests agree on one spelling.
const ACTIONS = Object.freeze({
  pinSession: 'workspace/pinSession',
  unpinSession: 'workspace/unpinSession',
  archiveSession: 'workspace/archiveSession',
  unarchiveSession: 'workspace/unarchiveSession',
  renameSession: 'session/rename',
  forkSession: 'session/fork',
  createSession: 'session/create',
  renameWorkspace: 'workspace/rename',
  deleteWorkspace: 'workspace/delete',
  openDesktopPath: 'desktopFiles/open',
  pickDirectory: 'directoryPicker/pick',
  createWorkspace: 'workspace/create',
  searchSessions: 'session/searchStream',
})

const SESSION_ACTIONS = Object.freeze([
  ACTIONS.pinSession,
  ACTIONS.unpinSession,
  ACTIONS.archiveSession,
  ACTIONS.unarchiveSession,
  ACTIONS.renameSession,
  ACTIONS.forkSession,
])

const WORKSPACE_ACTIONS = Object.freeze([
  ACTIONS.createSession,
  ACTIONS.renameWorkspace,
  ACTIONS.deleteWorkspace,
])

const GLOBAL_ACTIONS = Object.freeze([
  ACTIONS.openDesktopPath,
  ACTIONS.pickDirectory,
  ACTIONS.createWorkspace,
  ACTIONS.searchSessions,
])

/**
 * Read the same reactive access state the slot's official use*Access hooks
 * wrap. Reading the shared service directly lets a row loop and aggregated
 * projects ask per-resource questions without calling hooks inside loops.
 * Missing access state keeps the old fail-open behavior: controls stay visible
 * and the Host still performs the authoritative check.
 * @param {object | undefined} remoteAccess - the client `remoteAccess` service, when present.
 * @returns {{available: boolean, session: Function, workspace: Function, global: Function}}
 */
function createAccessReader(remoteAccess) {
  const available = Boolean(remoteAccess && typeof remoteAccess.source === 'function')
  const read = (kind, id, action) => {
    if (!available) return true
    try {
      const source = remoteAccess.source(kind, id, action)
      if (!source || typeof source.getSnapshot !== 'function') return false
      return source.getSnapshot() === true
    } catch {
      return false
    }
  }
  return {
    available,
    session(sessionId, action) {
      if (sessionId === null || sessionId === undefined || sessionId === '') return false
      return read('session', String(sessionId), action)
    },
    workspace(workspaceId, action) {
      if (workspaceId === null || workspaceId === undefined || workspaceId === '') return false
      return read('workspace', String(workspaceId), action)
    },
    global(action) {
      return read('global', '', action)
    },
  }
}

/**
 * List the (kind, id, action) questions the current view can ask. The caller
 * subscribes to these sources so permission changes re-render the sidebar even
 * when no session/workspace snapshot changed.
 * @param {{ projects?: object[], sessionIds?: string[] }} input - visible projects and session rows.
 * @returns {Array<[string, string, string]>} unique access descriptors.
 */
function collectPermissionSpecs({ projects = [], sessionIds = [] } = {}) {
  const specs = []
  const seen = new Set()
  const add = (kind, id, action) => {
    if (id === null || id === undefined) return
    // The global resource has no id; every other resource must name one.
    if (id === '' && kind !== 'global') return
    const key = kind + '\u0000' + String(id) + '\u0000' + action
    if (seen.has(key)) return
    seen.add(key)
    specs.push([kind, String(id), action])
  }

  for (const project of projects) {
    if (!project) continue
    const workspaces = new Set()
    if (project.primaryWorkspaceId !== null && project.primaryWorkspaceId !== undefined) {
      workspaces.add(project.primaryWorkspaceId)
    }
    for (const member of project.members || []) {
      if (member && member.id !== undefined) workspaces.add(member.id)
    }
    for (const id of workspaces) {
      for (const action of WORKSPACE_ACTIONS) add('workspace', id, action)
    }
  }
  for (const id of sessionIds) {
    for (const action of SESSION_ACTIONS) add('session', id, action)
  }
  for (const action of GLOBAL_ACTIONS) add('global', '', action)
  return specs
}

module.exports = { ACTIONS, SESSION_ACTIONS, WORKSPACE_ACTIONS, GLOBAL_ACTIONS, createAccessReader, collectPermissionSpecs }
