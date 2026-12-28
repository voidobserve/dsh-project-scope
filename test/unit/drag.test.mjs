import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { createDragController } = require(path.join(root, 'src', 'client', 'drag.js'))

function setupDom() {
  const listeners = new Map()
  const makeTarget = (surface) => ({
    addEventListener(type, fn) {
      const key = surface + ':' + type
      if (!listeners.has(key)) listeners.set(key, new Set())
      listeners.get(key).add(fn)
    },
    removeEventListener(type, fn) {
      const key = surface + ':' + type
      if (listeners.has(key)) listeners.get(key).delete(fn)
    },
  })
  const win = {
    ...makeTarget('window'),
    requestAnimationFrame() { return 1 },
    cancelAnimationFrame() {},
  }
  const doc = makeTarget('document')
  win.document = doc
  const previous = { window: globalThis.window, document: globalThis.document }
  globalThis.window = win
  globalThis.document = doc
  function dispatch(surface, type, event) {
    const key = surface + ':' + type
    for (const fn of [...(listeners.get(key) || [])]) fn(event)
  }
  function count(surface, type) {
    return (listeners.get(surface + ':' + type) || new Set()).size
  }
  function restore() {
    if (previous.window === undefined) delete globalThis.window
    else globalThis.window = previous.window
    if (previous.document === undefined) delete globalThis.document
    else globalThis.document = previous.document
  }
  return { win, doc, dispatch, count, restore }
}

function makeRows() {
  const rect = (top, bottom) => ({ top, bottom, left: 0, right: 200, width: 200, height: bottom - top })
  const row = (id, tier, top, bottom) => ({
    getBoundingClientRect: () => rect(top, bottom),
    getAttribute(name) {
      if (name === 'data-psx-drag-row') return id
      if (name === 'data-psx-drag-tier') return tier
      return null
    },
  })
  return [
    row('a', 'ordinary', 10, 42),
    row('b', 'ordinary', 44, 76),
    row('c', 'ordinary', 78, 110),
    row('fav', 'favorites', 112, 144),
  ]
}

function makeContainer(rows) {
  return {
    scrollTop: 0,
    scrollHeight: 160,
    clientHeight: 160,
    getBoundingClientRect: () => ({ top: 0, bottom: 160, left: 0, right: 200, width: 200, height: 160 }),
    querySelectorAll: () => rows,
  }
}

function makeHandle(container) {
  return {
    closest(selector) {
      return selector === '[data-psx-drag-container]' ? container : null
    },
    setPointerCapture() {},
    hasPointerCapture() { return false },
    releasePointerCapture() {},
  }
}

function pointerEvent(type, extra = {}) {
  return {
    type,
    pointerId: 1,
    pointerType: 'mouse',
    button: 0,
    isPrimary: true,
    clientX: 20,
    clientY: 100,
    preventDefault() {},
    stopPropagation() {},
    ...extra,
  }
}

test('mouse drag activates by movement, targets only the same tier and commits once', () => {
  const dom = setupDom()
  try {
    const rows = makeRows()
    const container = makeContainer(rows)
    const handle = makeHandle(container)
    const states = []
    const commits = []
    const controller = createDragController({
      onState: (state) => states.push(state),
      onCommit: (move) => commits.push(move),
      longPressMs: 20,
    })
    const down = pointerEvent('pointerdown', { currentTarget: handle, target: handle })
    assert.equal(controller.press(down, { kind: 'session', id: 'c', tier: 'ordinary', label: 'C' }), true)
    dom.dispatch('window', 'pointermove', pointerEvent('pointermove', { clientY: 58 }))
    assert.ok(states.length >= 1, 'an active state after crossing the mouse threshold')
    assert.equal(states.at(-1).active, true)
    assert.deepEqual(states.at(-1).target, { id: 'b', half: 'before' })
    dom.dispatch('window', 'pointerup', pointerEvent('pointerup', { clientY: 58 }))
    assert.deepEqual(commits, [{ kind: 'session', id: 'c', targetId: 'b', half: 'before', tier: 'ordinary' }])
    assert.equal(states[states.length - 1], null)
    assert.equal(controller.shouldIgnoreClick(), true)
    assert.equal(dom.count('window', 'pointermove'), 0)
    assert.equal(dom.count('document', 'contextmenu'), 0)
    controller.dispose()
  } finally {
    dom.restore()
  }
})

test('touch drag waits for the long press, then commits the target', async () => {
  const dom = setupDom()
  try {
    const rows = makeRows()
    const container = makeContainer(rows)
    const handle = makeHandle(container)
    const states = []
    const commits = []
    const controller = createDragController({
      onState: (state) => states.push(state),
      onCommit: (move) => commits.push(move),
      longPressMs: 20,
      touchTolerance: 8,
    })
    const down = pointerEvent('pointerdown', { pointerType: 'touch', currentTarget: handle, target: handle })
    controller.press(down, { kind: 'session', id: 'c', tier: 'ordinary', label: 'C' })
    assert.equal(states.length, 0, 'touch does not start on pointerdown')
    await new Promise((resolve) => setTimeout(resolve, 35))
    assert.equal(states.at(-1).active, true, 'long press activates the drag')
    dom.dispatch('window', 'pointermove', pointerEvent('pointermove', { pointerType: 'touch', clientY: 58 }))
    assert.deepEqual(states.at(-1).target, { id: 'b', half: 'before' })
    dom.dispatch('window', 'pointerup', pointerEvent('pointerup', { pointerType: 'touch', clientY: 58 }))
    assert.equal(commits.length, 1)
    assert.deepEqual(commits[0], { kind: 'session', id: 'c', targetId: 'b', half: 'before', tier: 'ordinary' })
    controller.dispose()
  } finally {
    dom.restore()
  }
})

test('moving before the long-press threshold cancels so a touch can still scroll', async () => {
  const dom = setupDom()
  try {
    const rows = makeRows()
    const container = makeContainer(rows)
    const handle = makeHandle(container)
    const states = []
    const commits = []
    const controller = createDragController({
      onState: (state) => states.push(state),
      onCommit: (move) => commits.push(move),
      longPressMs: 20,
    })
    controller.press(pointerEvent('pointerdown', { pointerType: 'touch', currentTarget: handle, target: handle }),
      { kind: 'session', id: 'c', tier: 'ordinary', label: 'C' })
    dom.dispatch('window', 'pointermove', pointerEvent('pointermove', { pointerType: 'touch', clientY: 120 }))
    await new Promise((resolve) => setTimeout(resolve, 35))
    assert.equal(states.filter((state) => state && state.active).length, 0)
    assert.equal(commits.length, 0)
    assert.equal(dom.count('window', 'pointermove'), 0)
    controller.dispose()
  } finally {
    dom.restore()
  }
})

test('escape cancels an active drag without committing or letting the key close the menu', () => {
  const dom = setupDom()
  try {
    const rows = makeRows()
    const container = makeContainer(rows)
    const handle = makeHandle(container)
    const commits = []
    let prevented = 0
    let stopped = 0
    const controller = createDragController({ onCommit: (move) => commits.push(move), longPressMs: 20 })
    controller.press(pointerEvent('pointerdown', { currentTarget: handle, target: handle }),
      { kind: 'session', id: 'c', tier: 'ordinary', label: 'C' })
    dom.dispatch('window', 'pointermove', pointerEvent('pointermove', { clientY: 60 }))
    dom.dispatch('window', 'keydown', {
      key: 'Escape',
      preventDefault() { prevented += 1 },
      stopPropagation() { stopped += 1 },
    })
    assert.equal(prevented, 1)
    assert.equal(stopped, 1)
    assert.equal(commits.length, 0)
    assert.equal(dom.count('window', 'pointermove'), 0)
    controller.dispose()
  } finally {
    dom.restore()
  }
})
