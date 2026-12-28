'use strict'

const { resolveDropTarget, edgeScrollStep } = require('../core/drag.js')

/**
 * Pointer Events drag controller shared by the project switcher and session list.
 *
 * The drag handle is the only activation zone:
 * - mouse: movement past a small threshold starts dragging without a hold delay;
 * - touch/pen: a short long-press starts dragging, while an earlier move cancels
 *   so a finger can still scroll when it touches a row by accident.
 *
 * Only rows from the same tier are valid drop targets. The controller never
 * reorders rows live; it reports the final move once on pointerup so a failed
 * drop can simply do nothing.
 */
function createDragController(options = {}) {
  const onChange = typeof options.onState === 'function' ? options.onState : () => {}
  const onCommit = typeof options.onCommit === 'function' ? options.onCommit : () => {}
  const longPressMs = options.longPressMs || 380
  const touchTolerance = options.touchTolerance || 8
  const mouseThreshold = options.mouseThreshold || 5
  const edge = options.edge || 44
  const maxStep = options.maxStep || 16

  let session = null
  let timer = null
  let frame = null
  let suppressUntil = 0

  const win = () => (typeof window !== 'undefined' ? window : null)
  const doc = () => {
    const w = win()
    return w && w.document ? w.document : (typeof document !== 'undefined' ? document : null)
  }
  const now = () => Date.now()
  const schedule = (cb) => {
    const w = win()
    if (w && typeof w.requestAnimationFrame === 'function') return w.requestAnimationFrame(cb)
    return setTimeout(cb, 16)
  }
  const unschedule = (id) => {
    if (id === null || id === undefined) return
    const w = win()
    if (w && typeof w.cancelAnimationFrame === 'function') w.cancelAnimationFrame(id)
    else clearTimeout(id)
  }

  function findContainer(target) {
    if (!target || typeof target.closest !== 'function') return null
    return target.closest('[data-psx-drag-container]')
  }

  function currentRows(meta) {
    if (!session) return []
    const container = session.container
    const box = container.getBoundingClientRect ? container.getBoundingClientRect() : null
    const nodes = Array.from(container.querySelectorAll('[data-psx-drag-row]'))
    const rows = []
    for (const node of nodes) {
      const id = node.getAttribute('data-psx-drag-row')
      const tier = node.getAttribute('data-psx-drag-tier')
      if (id === null || id === meta.id || tier !== meta.tier) continue
      const rect = node.getBoundingClientRect ? node.getBoundingClientRect() : null
      if (!rect) continue
      if (box && (rect.bottom <= box.top || rect.top >= box.bottom)) continue
      rows.push({ id, top: rect.top, bottom: rect.bottom })
    }
    return rows
  }

  function computeTarget() {
    if (!session) return null
    return resolveDropTarget(currentRows(session.meta), session.y)
  }

  function emit() {
    if (!session || !session.active) {
      onChange(null)
      return
    }
    onChange({
      kind: session.meta.kind,
      id: session.meta.id,
      tier: session.meta.tier,
      label: session.meta.label || '',
      pointerType: session.pointerType,
      x: session.x,
      y: session.y,
      target: session.target || null,
      active: true,
    })
  }

  function startAutoScroll() {
    if (frame !== null) return
    const tick = () => {
      frame = null
      if (!session || !session.active) return
      const container = session.container
      const box = container.getBoundingClientRect ? container.getBoundingClientRect() : null
      if (!box) return
      const step = edgeScrollStep(
        session.y - box.top,
        container.scrollTop || 0,
        container.scrollHeight || 0,
        container.clientHeight || 0,
        edge,
        maxStep,
      )
      if (step !== 0) {
        const max = Math.max(0, (container.scrollHeight || 0) - (container.clientHeight || 0))
        const before = container.scrollTop || 0
        container.scrollTop = Math.max(0, Math.min(max, before + step))
        if ((container.scrollTop || 0) !== before) {
          session.target = computeTarget()
          emit()
        }
      }
      frame = schedule(tick)
    }
    frame = schedule(tick)
  }

  function stopAutoScroll() {
    if (frame !== null) {
      unschedule(frame)
      frame = null
    }
  }

  function activate() {
    if (!session || session.active) return
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    session.active = true
    session.target = computeTarget()
    emit()
    startAutoScroll()
  }

  function releasePointer(current) {
    if (!current || !current.captureTarget) return
    try {
      const target = current.captureTarget
      if (typeof target.hasPointerCapture === 'function' && target.hasPointerCapture(current.pointerId)) {
        target.releasePointerCapture(current.pointerId)
      }
    } catch {
      // Capture may already be gone after pointercancel or element removal.
    }
  }

  function removeListeners(current) {
    const w = win()
    const d = doc()
    if (w) {
      w.removeEventListener('pointermove', onPointerMove, { passive: false })
      w.removeEventListener('pointerup', onPointerUp)
      w.removeEventListener('pointercancel', onPointerCancel)
      w.removeEventListener('keydown', onKeyDown, true)
      w.removeEventListener('blur', onBlur)
    }
    if (d) d.removeEventListener('contextmenu', onContextMenu, true)
    releasePointer(current)
  }

  function finish(commit) {
    const current = session
    if (!current) return
    session = null
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    stopAutoScroll()
    removeListeners(current)
    if (current.active) suppressUntil = now() + 400
    if (commit && current.active && current.target) {
      onCommit({
        kind: current.meta.kind,
        id: current.meta.id,
        targetId: current.target.id,
        half: current.target.half,
        tier: current.meta.tier,
      })
    }
    onChange(null)
  }

  function onPointerMove(event) {
    if (!session) return
    if (event.pointerId !== undefined && session.pointerId !== undefined && event.pointerId !== session.pointerId) return
    const x = Number(event.clientX)
    const y = Number(event.clientY)
    if (!Number.isFinite(x) || !Number.isFinite(y)) return
    const distance = Math.hypot(x - session.startX, y - session.startY)
    if (!session.active) {
      const mouse = session.pointerType === 'mouse'
      if (mouse) {
        if (distance < mouseThreshold) return
        session.x = x
        session.y = y
        activate()
      } else if (distance > touchTolerance) {
        finish(false)
        return
      } else {
        return
      }
    }
    if (typeof event.preventDefault === 'function') event.preventDefault()
    session.x = x
    session.y = y
    session.target = computeTarget()
    emit()
  }

  function onPointerUp(event) {
    if (!session) return
    if (event.pointerId !== undefined && session.pointerId !== undefined && event.pointerId !== session.pointerId) return
    if (typeof event.preventDefault === 'function') event.preventDefault()
    finish(true)
  }

  function onPointerCancel(event) {
    if (!session) return
    if (event.pointerId !== undefined && session.pointerId !== undefined && event.pointerId !== session.pointerId) return
    finish(false)
  }

  function onKeyDown(event) {
    if (event.key !== 'Escape' || !session) return
    if (typeof event.preventDefault === 'function') event.preventDefault()
    if (typeof event.stopPropagation === 'function') event.stopPropagation()
    finish(false)
  }

  function onBlur() {
    finish(false)
  }

  function onContextMenu(event) {
    if (!session) return
    if (typeof event.preventDefault === 'function') event.preventDefault()
    if (typeof event.stopPropagation === 'function') event.stopPropagation()
  }

  function press(event, meta) {
    if (!event || !meta || session) return false
    if (event.button !== undefined && event.button !== 0) return false
    if (event.isPrimary === false) return false
    const w = win()
    if (!w) return false
    const target = event.currentTarget || event.target
    const container = findContainer(target)
    if (!container || typeof container.querySelectorAll !== 'function') return false
    const pointerType = event.pointerType || 'mouse'
    const pointerId = event.pointerId
    if (typeof event.preventDefault === 'function') event.preventDefault()
    if (typeof event.stopPropagation === 'function') event.stopPropagation()
    try {
      if (target && typeof target.setPointerCapture === 'function' && pointerId !== undefined) {
        target.setPointerCapture(pointerId)
      }
    } catch {
      // Pointer capture is a convenience, not a prerequisite.
    }
    session = {
      meta,
      pointerType,
      pointerId,
      captureTarget: target,
      container,
      startX: Number(event.clientX) || 0,
      startY: Number(event.clientY) || 0,
      x: Number(event.clientX) || 0,
      y: Number(event.clientY) || 0,
      active: false,
      target: null,
    }
    w.addEventListener('pointermove', onPointerMove, { passive: false })
    w.addEventListener('pointerup', onPointerUp)
    w.addEventListener('pointercancel', onPointerCancel)
    w.addEventListener('keydown', onKeyDown, true)
    w.addEventListener('blur', onBlur)
    const d = doc()
    if (d) d.addEventListener('contextmenu', onContextMenu, true)
    if (pointerType !== 'mouse') {
      timer = setTimeout(() => {
        timer = null
        activate()
      }, longPressMs)
    }
    return true
  }

  function dispose() {
    if (session) finish(false)
  }

  function shouldIgnoreClick() {
    return now() < suppressUntil || Boolean(session && session.active)
  }

  return { press, dispose, shouldIgnoreClick, longPressMs }
}

module.exports = { createDragController }
