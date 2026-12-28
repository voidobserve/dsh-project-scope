'use strict'

function normalizeQuery(query) {
  return String(query === undefined || query === null ? '' : query).trim().toLowerCase()
}

function titleMatches(rows, query, limit = 50) {
  const needle = normalizeQuery(query)
  if (needle === '' || !Array.isArray(rows)) return []
  return rows
    .filter((row) => {
      const title = String(row.title || row.displayTitle || '').toLowerCase()
      return title.includes(needle)
    })
    .sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0))
    .slice(0, limit)
    .map((row) => ({ row, snippet: '' }))
}

function hostMatches(items, { rowsById, projectIds, archivedIds, limit = 50 }) {
  const titles = []
  const content = []
  const seen = new Set()
  if (!Array.isArray(items)) return { titles, content }
  for (const item of items) {
    if (!item || typeof item.sessionId !== 'string' || seen.has(item.sessionId)) continue
    if (!projectIds.has(item.sessionId) || archivedIds.has(item.sessionId)) continue
    const row = rowsById[item.sessionId]
    if (!row) continue
    seen.add(item.sessionId)
    if (titles.length + content.length >= limit) break
    if (item.field === 'title') titles.push({ row, snippet: '' })
    else if (typeof item.snippet === 'string' && item.snippet !== '') content.push({ row, snippet: item.snippet })
  }
  return { titles, content }
}

module.exports = { normalizeQuery, titleMatches, hostMatches }
