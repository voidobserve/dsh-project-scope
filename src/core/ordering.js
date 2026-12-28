'use strict'

const { isDefaultWorkspace } = require('./paths.js')

function projectTier(project, favoriteSet) {
  if (project.isUngrouped) return 'ungrouped'
  if (project.isDefault || isDefaultWorkspace(project)) return 'default'
  if (favoriteSet.has(project.key)) return 'favorites'
  return 'ordinary'
}

function recentProjects(projects, { favorites, activityOf }) {
  const favoriteAt = new Map((favorites || []).map((entry) => [entry.key, entry.at || 0]))
  const favoriteSet = new Set(favoriteAt.keys())
  const current = activityOf && typeof activityOf.get === 'function' ? activityOf : new Map()
  const indexed = projects.map((project, index) => ({ project, index }))
  const byInput = (a, b) => a.index - b.index
  const defaults = indexed.filter(({ project }) => projectTier(project, favoriteSet) === 'default')
    .sort((a, b) => byInput(a, b) || a.index - b.index || 0)
  const favoritesRows = indexed.filter(({ project }) => projectTier(project, favoriteSet) === 'favorites')
    .sort((a, b) => {
      const atA = favoriteAt.get(a.project.key) || 0
      const atB = favoriteAt.get(b.project.key) || 0
      return atA - atB || a.index - b.index
    })
  const ordinary = indexed.filter(({ project }) => projectTier(project, favoriteSet) === 'ordinary')
    .sort((a, b) => {
      const diff = (current.get(b.project.key) || 0) - (current.get(a.project.key) || 0)
      return diff || a.index - b.index
    })
  const ungrouped = indexed.filter(({ project }) => projectTier(project, favoriteSet) === 'ungrouped')
    .sort((a, b) => a.index - b.index)
  return [...defaults, ...favoritesRows, ...ordinary, ...ungrouped].map(({ project }) => project)
}

function manualProjects(projects, { favorites, activityOf, savedIds }) {
  const recent = recentProjects(projects, { favorites, activityOf })
  const recentRank = new Map(recent.map((project, index) => [project.key, index]))
  const favoriteSet = new Set((favorites || []).map((entry) => entry.key))
  const saved = Array.isArray(savedIds) ? savedIds : []
  const savedIndex = new Map()
  saved.forEach((id, index) => { if (!savedIndex.has(id)) savedIndex.set(id, index) })
  const indexed = projects.map((project, index) => ({ project, index }))
  const renderTier = (name) => {
    const rows = indexed.filter(({ project }) => projectTier(project, favoriteSet) === name)
    const known = rows.filter(({ project }) => savedIndex.has(project.key))
      .sort((a, b) => savedIndex.get(a.project.key) - savedIndex.get(b.project.key))
    const missing = rows.filter(({ project }) => !savedIndex.has(project.key))
      .sort((a, b) => {
        const diff = (recentRank.get(a.project.key) || 0) - (recentRank.get(b.project.key) || 0)
        return diff || a.index - b.index
      })
    return [...missing, ...known]
  }
  const defaults = renderTier('default')
  const favoritesRows = renderTier('favorites')
  const ordinary = renderTier('ordinary')
  const ungrouped = renderTier('ungrouped')
  return [...defaults, ...favoritesRows, ...ordinary, ...ungrouped].map(({ project }) => project)
}

function orderProjects(projects, options) {
  const mode = options && options.mode === 'manual' ? 'manual' : 'recent'
  return mode === 'manual' ? manualProjects(projects, options) : recentProjects(projects, options)
}

function seedProjectOrder(orderedProjects) {
  return orderedProjects.filter((project) => !project.isUngrouped).map((project) => project.key)
}

function sessionTier(row, pinnedSet, archivedSet) {
  if (archivedSet.has(row.id)) return 'archived'
  if (pinnedSet.has(row.id)) return 'pinned'
  return 'ordinary'
}

function sessionComparator(pinnedRank) {
  return (a, b) => {
    const rankA = pinnedRank.has(a.id) ? pinnedRank.get(a.id) : Number.MAX_SAFE_INTEGER
    const rankB = pinnedRank.has(b.id) ? pinnedRank.get(b.id) : Number.MAX_SAFE_INTEGER
    const pinnedDiff = rankA - rankB
    if (pinnedDiff !== 0) return pinnedDiff
    const timeDiff = (b.updatedAt || 0) - (a.updatedAt || 0)
    if (timeDiff !== 0) return timeDiff
    return String(a.id).localeCompare(String(b.id))
  }
}

function recentSessionOrder(rows, { pinnedIds, archivedIds }) {
  const pinnedSet = new Set(pinnedIds || [])
  const archivedSet = new Set(archivedIds || [])
  const pinnedRank = new Map((pinnedIds || []).map((id, index) => [id, index]))
  const pinned = []
  const ordinary = []
  const archived = []
  for (const row of rows) {
    const tier = sessionTier(row, pinnedSet, archivedSet)
    if (tier === 'archived') archived.push(row)
    else if (tier === 'pinned') pinned.push(row)
    else ordinary.push(row)
  }
  pinned.sort(sessionComparator(pinnedRank))
  ordinary.sort(sessionComparator(pinnedRank))
  archived.sort(sessionComparator(pinnedRank))
  return [...pinned, ...ordinary, ...archived]
}

function orderSessionRows(rows, options) {
  const mode = options && options.mode === 'manual' ? 'manual' : 'recent'
  const recent = recentSessionOrder(rows, options)
  if (mode === 'recent') return recent
  const saved = Array.isArray(options.savedIds) ? options.savedIds : []
  const savedIndex = new Map()
  saved.forEach((id, index) => { if (!savedIndex.has(id)) savedIndex.set(id, index) })
  const recentRank = new Map(recent.map((row, index) => [row.id, index]))
  const pinnedSet = new Set(options.pinnedIds || [])
  const archivedSet = new Set(options.archivedIds || [])
  const byTier = { pinned: [], ordinary: [], archived: [] }
  for (const row of rows) byTier[sessionTier(row, pinnedSet, archivedSet)].push(row)
  const renderTier = (tier) => {
    const known = byTier[tier].filter((row) => savedIndex.has(row.id))
      .sort((a, b) => savedIndex.get(a.id) - savedIndex.get(b.id))
    const missing = byTier[tier].filter((row) => !savedIndex.has(row.id))
      .sort((a, b) => (recentRank.get(a.id) || 0) - (recentRank.get(b.id) || 0))
    return [...missing, ...known]
  }
  return [...renderTier('pinned'), ...renderTier('ordinary'), ...renderTier('archived')]
}

function seedSessionOrder(orderedRows) {
  return orderedRows.map((row) => row.id)
}

function moveId(ids, sourceId, targetId, half) {
  const list = Array.isArray(ids) ? ids.slice() : []
  if (sourceId === targetId) return list
  const sourceIndex = list.indexOf(sourceId)
  const targetIndex = list.indexOf(targetId)
  if (sourceIndex === -1 || targetIndex === -1) return list
  list.splice(sourceIndex, 1)
  let insertAt = list.indexOf(targetId)
  if (insertAt === -1) return Array.isArray(ids) ? ids.slice() : []
  if (half === 'after') insertAt += 1
  list.splice(insertAt, 0, sourceId)
  return list
}

function promoteId(ids, id) {
  const list = Array.isArray(ids) ? ids : []
  return [id, ...list.filter((item) => item !== id)]
}

module.exports = {
  projectTier,
  recentProjects,
  manualProjects,
  orderProjects,
  seedProjectOrder,
  sessionTier,
  recentSessionOrder,
  orderSessionRows,
  seedSessionOrder,
  moveId,
  promoteId,
}
