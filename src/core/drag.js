'use strict'

/**
 * Resolve the row an insertion point belongs to using row midpoints.
 * Rows must be ordered top to bottom and carry viewport top/bottom edges.
 * @returns {{id:string, half:'before'|'after'}|null}
 */
function resolveDropTarget(rows, y) {
  if (!Array.isArray(rows) || rows.length === 0) return null
  const usable = rows.filter((row) => row && typeof row.id === 'string'
    && Number.isFinite(row.top) && Number.isFinite(row.bottom) && row.bottom >= row.top)
  if (usable.length === 0) return null
  usable.sort((a, b) => a.top - b.top)
  for (const row of usable) {
    const center = (row.top + row.bottom) / 2
    if (y < center) return { id: row.id, half: 'before' }
  }
  return { id: usable[usable.length - 1].id, half: 'after' }
}

/**
 * Pixels to scroll this animation frame when a drag is near a scroller edge.
 * Positive scrolls down, negative scrolls up, zero leaves the scroller alone.
 */
function edgeScrollStep(pointerY, scrollTop, scrollHeight, clientHeight, edge = 44, maxStep = 16) {
  if (![pointerY, scrollTop, scrollHeight, clientHeight].every(Number.isFinite)) return 0
  if (scrollHeight <= clientHeight) return 0
  const top = 0
  const bottom = clientHeight
  if (pointerY < top + edge) {
    const ratio = Math.min(1, Math.max(0, (top + edge - pointerY) / edge))
    return -Math.max(1, Math.round(maxStep * ratio))
  }
  if (pointerY > bottom - edge) {
    const ratio = Math.min(1, Math.max(0, (pointerY - (bottom - edge)) / edge))
    return Math.max(1, Math.round(maxStep * ratio))
  }
  return 0
}

module.exports = { resolveDropTarget, edgeScrollStep }
