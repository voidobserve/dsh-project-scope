'use strict'

function lastActivity(row) {
  if (!row) return 0
  const stamp = row.updatedAt || row.createdAt
  if (typeof stamp === 'number') return Number.isFinite(stamp) ? stamp : 0
  const value = stamp ? Date.parse(stamp) : 0
  return Number.isFinite(value) ? value : 0
}

function titleOf(row, fallback) {
  if (!row) return fallback
  return row.title || row.displayTitle || fallback
}

function relativeTime(value, now) {
  if (!value) return ''
  const diff = Math.max(0, now - value)
  const minute = 60000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return 'now'
  if (diff < hour) return Math.floor(diff / minute) + 'm'
  if (diff < day) return Math.floor(diff / hour) + 'h'
  if (diff < 7 * day) return Math.floor(diff / day) + 'd'
  const date = new Date(value)
  return date.getMonth() + 1 + '/' + date.getDate()
}

module.exports = { lastActivity, titleOf, relativeTime }
