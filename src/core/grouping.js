'use strict'

const { normalizePath, baseName, resolveRoot, isDefaultWorkspace } = require('./paths.js')
const { lastActivity, titleOf } = require('./format.js')
const { UNGROUPED_KEY } = require('./status.js')

function workspaceRows(snapshot, environments) {
  if (!snapshot || !Array.isArray(snapshot.items)) return []
  const envList = Array.isArray(environments) ? environments : []
  const envById = new Map(envList.map((env) => [env && env.environmentId, env]))
  return snapshot.items.map((row) => {
    const env = envById.get(row.defaultEnvironmentId)
    const resources = env && Array.isArray(env.resources) ? env.resources : []
    const dirs = resources
      .filter((resource) => resource && resource.kind === 'dir' && typeof resource.path === 'string')
      .map((resource) => normalizePath(resource.path))
      .filter(Boolean)
    const path = normalizePath(row.path || dirs[0] || '')
    const directories = dirs.length > 0 ? dirs : (path === '' ? [] : [path])
    return {
      id: row.workspaceId,
      title: row.title || baseName(path) || path,
      path,
      directories,
      sessionIds: Array.isArray(row.sessionIds) ? row.sessionIds.slice() : [],
    }
  })
}

function sessionRows(snapshot) {
  if (!snapshot || !snapshot.byId) return []
  return Object.values(snapshot.byId)
}

function isArchived(snapshot, id) {
  const ids = snapshot && snapshot.archivedSessionIds
  return Array.isArray(ids) && ids.indexOf(id) !== -1
}

function groupProjects({ workspaces, sessionIds, rules, sessionRules, titles }) {
  const buckets = new Map()
  const ownerOfSession = new Map()
  const titleMap = titles && typeof titles === 'object' ? titles : {}
  const ruleMap = sessionRules && typeof sessionRules === 'object' ? sessionRules : {}
  const knownSessions = Array.isArray(sessionIds) ? sessionIds.slice() : []
  const knownSet = new Set(knownSessions)

  for (const workspace of workspaces) {
    const rootPath = resolveRoot(workspace.path, rules)
    const key = rootPath.toLowerCase()
    let bucket = buckets.get(key)
    if (bucket === undefined) {
      bucket = {
        key,
        path: rootPath,
        title: '',
        sessionIds: [],
        workspaceIds: [],
        members: [],
        primaryWorkspaceId: null,
        isUngrouped: false,
      }
      buckets.set(key, bucket)
    }
    const memberPath = normalizePath(workspace.path)
    const directories = Array.isArray(workspace.directories) && workspace.directories.length > 0
      ? workspace.directories
      : (memberPath === '' ? [] : [memberPath])
    bucket.members.push({
      id: workspace.id,
      path: memberPath,
      title: workspace.title,
      directories,
    })
    if (normalizePath(workspace.path).toLowerCase() === key) {
      bucket.primaryWorkspaceId = workspace.id
      bucket.hostTitle = workspace.title || ''
    }
    bucket.workspaceIds.push(workspace.id)
    for (const id of workspace.sessionIds) {
      if (bucket.sessionIds.indexOf(id) === -1) bucket.sessionIds.push(id)
      if (!ownerOfSession.has(id)) ownerOfSession.set(id, workspace.id)
    }
  }

  const explicitUngrouped = new Set()
  for (const sessionId of Object.keys(ruleMap)) {
    const rawTarget = ruleMap[sessionId]
    if (typeof rawTarget !== 'string' || rawTarget === '') continue
    const rootPath = normalizePath(rawTarget)
    const key = rootPath.toLowerCase()
    for (const bucket of buckets.values()) {
      if (bucket.key === key) continue
      const index = bucket.sessionIds.indexOf(sessionId)
      if (index !== -1) bucket.sessionIds.splice(index, 1)
    }
    if (key === '') {
      explicitUngrouped.add(sessionId)
      continue
    }
    let target = buckets.get(key)
    if (target === undefined) {
      target = {
        key,
        path: rootPath,
        title: '',
        sessionIds: [],
        workspaceIds: [],
        members: [],
        primaryWorkspaceId: null,
        isUngrouped: false,
      }
      buckets.set(key, target)
    }
    if (target.sessionIds.indexOf(sessionId) === -1) target.sessionIds.push(sessionId)
    if (target.primaryWorkspaceId === null) target.primaryWorkspaceId = ownerOfSession.get(sessionId) || null
  }

  const projects = []
  for (const bucket of buckets.values()) {
    bucket.members.sort((left, right) => String(left.path).length - String(right.path).length)
    if (titleMap[bucket.key]) bucket.title = titleMap[bucket.key]
    else if (bucket.hostTitle) bucket.title = bucket.hostTitle
    else bucket.title = baseName(bucket.path) || bucket.path
    bucket.isDefault = isDefaultWorkspace({ path: bucket.path, title: bucket.title }) || bucket.hostTitle === 'default-workspace'
    delete bucket.hostTitle
    const liveSessions = bucket.sessionIds.filter((id) => knownSet.has(id))
    if (bucket.members.length === 0 && liveSessions.length === 0) continue
    projectPush(projects, bucket, liveSessions)
  }

  const accounted = new Set()
  for (const bucket of buckets.values()) {
    for (const id of bucket.sessionIds) accounted.add(id)
  }
  for (const id of Object.keys(ruleMap)) accounted.add(id)
  const ungrouped = knownSessions.filter((id) => !accounted.has(id) || explicitUngrouped.has(id))
  if (ungrouped.length > 0) {
    projects.push({
      key: UNGROUPED_KEY,
      path: '',
      title: '',
      sessionIds: ungrouped,
      workspaceIds: [],
      members: [],
      primaryWorkspaceId: null,
      isUngrouped: true,
      isDefault: false,
    })
  }
  return projects
}

function projectPush(projects, bucket, liveSessions) {
  projects.push({
    key: bucket.key,
    path: bucket.path,
    title: bucket.title,
    sessionIds: bucket.sessionIds,
    liveSessionIds: liveSessions,
    workspaceIds: bucket.workspaceIds,
    members: bucket.members,
    primaryWorkspaceId: bucket.primaryWorkspaceId,
    isUngrouped: false,
    isDefault: bucket.isDefault,
  })
}

module.exports = {
  UNGROUPED_KEY,
  workspaceRows,
  sessionRows,
  isArchived,
  groupProjects,
  lastActivity,
  titleOf,
}
