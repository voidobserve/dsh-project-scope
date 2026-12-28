// Offline render smoke test for the sidebar entry.
//
// Loads client.js in Node with a minimal React stub and fake DSH services, then
// renders the component once per scenario. It catches the class of bug that is
// otherwise only visible as a red error box in the running app: undefined
// identifiers, bad field access, hook-order crashes in a single pass, and
// missing-service handling.
//
// Run: node test/render-smoke.mjs

import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const here = path.dirname(fileURLToPath(import.meta.url))
const clientPath = path.join(here, '..', 'client.js')

let captured = null
const storage = new Map()

globalThis.window = {
  __ModuleLoader__: {
    load(definition) {
      captured = definition
    },
  },
  localStorage: {
    getItem: (key) => (storage.has(key) ? storage.get(key) : null),
    setItem: (key, value) => storage.set(key, String(value)),
    removeItem: (key) => storage.delete(key),
  },
  setInterval: () => 0,
  clearInterval: () => {},
  confirm: () => false,
}

globalThis.document = {
  visibilityState: 'visible',
  addEventListener() {},
  removeEventListener() {},
}

// ---------------------------------------------------------------- React stub

let hookValues = []
let hookCursor = 0

function resetHooks() {
  hookCursor = 0
}

function nextSlot(initial) {
  const index = hookCursor++
  if (hookValues.length <= index) hookValues[index] = initial
  return index
}

const React = {
  createElement(type, props, ...children) {
    const node = { type, props: props || {}, children }
    // The row menu measures its anchor through refs; hand the stub a fake box.
    if (node.props.ref && typeof node.props.ref === 'object') {
      node.props.ref.current = { getBoundingClientRect: () => ({ top: 0, bottom: 32, left: 0, right: 240, width: 240, height: 32 }) }
    }
    return node
  },
  useReducer(reducer, initial) {
    const index = nextSlot(initial)
    const dispatch = () => {}
    return [hookValues[index], dispatch]
  },
  useState(initial) {
    const index = nextSlot(typeof initial === 'function' ? initial() : initial)
    const set = (value) => {
      hookValues[index] = typeof value === 'function' ? value(hookValues[index]) : value
    }
    return [hookValues[index], set]
  },
  useMemo(factory) {
    const index = hookCursor++
    hookValues[index] = factory()
    return hookValues[index]
  },
  useEffect(effect) {
    const index = hookCursor++
    if (hookValues.length <= index) hookValues[index] = effect()
    return undefined
  },
  useRef(initial) {
    const index = nextSlot({ current: initial })
    return hookValues[index]
  },
  useCallback(callback) {
    const index = nextSlot(callback)
    return hookValues[index]
  },
  Fragment: 'fragment',
}

const fakeRequire = (name) => {
  if (name === 'react') return React
  throw new Error('unexpected require in smoke test: ' + name)
}

// -------------------------------------------------------------- DSH services

const storeOf = (value) => ({
  getSnapshot: () => value,
  subscribe: () => () => {},
})

const session = (id, title, updatedAt, extra) => ({
  id,
  title,
  displayTitle: title,
  blank: false,
  running: false,
  retainedBy: {},
  updatedAt,
  ...extra,
})

function makeServices({ withSessions = true, current = null } = {}) {
  const rows = {
    s1: session('s1', 'root session', 3000),
    s2: session('s2', 'code session', 2000),
    s3: session('s3', 'archived session', 1000),
    s4: session('s4', 'other session', 500),
  }
  if (current !== null && rows[current]) rows[current].retainedBy = { mainView: 1 }
  const sessionsSnapshot = {
    ids: ['s1', 's2', 's3', 's4'],
    byId: rows,
    phase: 'ready',
    projectionsBySession: {},
  }
  const workspacesSnapshot = {
    items: [
      {
        workspaceId: 'w-root',
        path: 'D:\\project\\demo',
        title: 'demo',
        sessionIds: ['s1', 's2'],
        createdAt: '2026-11-01T00:00:00.000Z',
        updatedAt: '2026-11-01T00:00:00.000Z',
      },
      {
        workspaceId: 'w-code',
        path: 'D:\\project\\demo\\code\\project-demo',
        title: 'project-demo',
        sessionIds: ['s2', 's3'],
        createdAt: '2026-11-02T00:00:00.000Z',
        updatedAt: '2026-11-02T00:00:00.000Z',
      },
      {
        workspaceId: 'w-other',
        path: 'D:\\project\\other',
        title: 'other',
        sessionIds: ['s4'],
        createdAt: '2026-11-03T00:00:00.000Z',
        updatedAt: '2026-11-03T00:00:00.000Z',
      },
    ],
    archivedSessionIds: ['s3'],
    pinnedSessionIds: ['s1'],
    state: 'idle',
    phase: 'ready',
    error: null,
  }
  return {
    sessions: withSessions
      ? { list: storeOf(sessionsSnapshot), using: async () => undefined }
      : undefined,
    workspaces: { list: storeOf(workspacesSnapshot) },
    uiWorkspace: {
      openSession() {},
      openWorkspace() {},
      pinSession() {},
      unpinSession() {},
      archiveSession() {},
      unarchiveSession() {},
      forkSession() {},
    },
  }
}

function makeContext(services) {
  return {
    effect(effect) {
      effect()
    },
    locale: {
      register: () => () => {},
      bind: () => (key, params) => (params === undefined ? key : key + JSON.stringify(params)),
    },
    slots: {
      inject: (key, callback) => callback(),
      register: (options, Component) => {
        registered = Component
        return () => {}
      },
    },
    // Read lazily: cordis throws when an un-injected service is read, so a test
    // that wants to reproduce that must fail here, on access, not on construction.
    get remote() {
      return services.remote
    },
    get: (name) => services[name],
  }
}

// ------------------------------------------------------------------- helpers

let registered = null

function collectText(node, out = []) {
  if (node === null || node === undefined || node === false) return out
  if (node.type === 'style') return out
  if (typeof node === 'string' || typeof node === 'number') {
    out.push(String(node))
    return out
  }
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out)
    return out
  }
  if (typeof node === 'object') {
    for (const child of node.children || []) collectText(child, out)
    if (node.props && Array.isArray(node.props.children)) collectText(node.props.children, out)
    else if (node.props && typeof node.props.children === 'string') collectText(node.props.children, out)
  }
  return out
}

function renderScenario(name, { services, props } = {}) {
  const ctx = makeContext(services || makeServices())
  registered = null
  const plugin = captured.factory(fakeRequire)
  plugin.apply(ctx)
  if (typeof registered !== 'function') throw new Error(name + ': no component registered')

  const element = registered({
    wide: true,
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    useSessionStatus: (selector) => selector(new Map()),
    ...props,
  })
  hookValues = []
  resetHooks()
  const tree = element.type(element.props)
  const text = collectText(tree).join(' | ')
  if (text.includes('project-scope render error')) {
    throw new Error(name + ': component rendered its error box: ' + text)
  }
  return text
}

function mount(services, extraProps = {}) {
  const ctx = makeContext(services)
  registered = null
  const plugin = captured.factory(fakeRequire)
  plugin.apply(ctx)
  if (typeof registered !== 'function') throw new Error('no component registered')
  const props = {
    wide: true,
    useSectionScroller: () => ({ bindScrollerRef: () => {} }),
    useSessionStatus: (selector) => selector(new Map()),
    ...extraProps,
  }
  hookValues = []
  return {
    renderTree() {
      resetHooks()
      const element = registered(props)
      return element.type(element.props)
    },
    render() {
      return collectText(this.renderTree()).join(' | ')
    },
  }
}

// The stub tree is a plain object graph, so a click is just calling the prop.
function walkNode(node, visit) {
  if (!node || typeof node !== 'object') return
  if (Array.isArray(node)) {
    for (const child of node) walkNode(child, visit)
    return
  }
  visit(node)
  for (const child of node.children || []) walkNode(child, visit)
  if (node.props && Array.isArray(node.props.children)) walkNode(node.props.children, visit)
}

function findBy(tree, predicate) {
  let found = null
  walkNode(tree, (node) => {
    if (found === null && node.props && predicate(node)) found = node
  })
  return found
}

function findAll(tree, predicate) {
  const out = []
  walkNode(tree, (node) => {
    if (node.props && predicate(node)) out.push(node)
  })
  return out
}

const fakeRect = () => ({ top: 0, bottom: 32, left: 0, right: 240, width: 240, height: 32 })

function clickNode(node, label) {
  if (!node || !node.props || typeof node.props.onClick !== 'function') throw new Error('no clickable node: ' + label)
  node.props.onClick({
    stopPropagation() {},
    preventDefault() {},
    currentTarget: { getBoundingClientRect: fakeRect },
  })
}

function hasClass(node, name) {
  return String((node.props && node.props.className) || '').indexOf(name) !== -1
}

function hasExactClass(node, name) {
  return String((node.props && node.props.className) || '').split(/\s+/).includes(name)
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

function pressAltArrow(node, key) {
  if (!node || !node.props || typeof node.props.onKeyDown !== 'function') throw new Error('row is not keyboard-handled')
  node.props.onKeyDown({
    altKey: true,
    key,
    target: node,
    currentTarget: node,
    preventDefault() {},
    stopPropagation() {},
  })
}

function projectRows(app) {
  return findAll(app.renderTree(), (node) => hasClass(node, 'psx-menu-row')).map((node) => node.props.title)
}

function addDemoSession(services, workspaceIndex, id, title, updatedAt) {
  const snapshot = services.workspaces.list.getSnapshot()
  snapshot.items[workspaceIndex].sessionIds.push(id)
  services.sessions.list.getSnapshot().ids.push(id)
  services.sessions.list.getSnapshot().byId[id] = session(id, title, updatedAt)
}

// Default-allow access state keyed like the real remoteAccess sources; entries
// listed in `deny` answer false, everything else answers true.
function makeRemoteAccess({ deny = [] } = {}) {
  const denied = new Set(deny)
  return {
    source(kind, id, action) {
      const key = `${kind}:${id}:${action}`
      return {
        getSnapshot: () => !denied.has(key),
        subscribe: () => () => {},
      }
    },
  }
}

function menuLabels(node) {
  return collectText(node).join(' | ').split(' | ').map((item) => item.trim()).filter(Boolean)
}

// -------------------------------------------------------------------- checks

const failures = []
function check(name, fn) {
  try {
    fn()
    console.log('PASS  ' + name)
  } catch (error) {
    failures.push(name + ': ' + (error && error.message))
    console.log('FAIL  ' + name + ' -> ' + (error && error.message))
  }
}

async function acheck(name, fn) {
  try {
    await fn()
    console.log('PASS  ' + name)
  } catch (error) {
    failures.push(name + ': ' + (error && error.message))
    console.log('FAIL  ' + name + ' -> ' + (error && error.message))
  }
}

await import(pathToFileURL(clientPath).href)
if (captured === null) throw new Error('client.js did not call window.__ModuleLoader__.load')

check('renders with sessions, workspaces and a merged project', () => {
  const text = renderScenario('normal')
  if (!text.includes('demo')) throw new Error('project title missing from render')
  if (!text.includes('root session')) throw new Error('session row missing from render')
})

check('leaves the slot unregistered when a required service is unavailable', () => {
  const originalError = console.error
  console.error = () => {}
  try {
    const services = makeServices({ withSessions: false })
    const ctx = makeContext(services)
    registered = null
    const plugin = captured.factory(fakeRequire)
    plugin.apply(ctx)
    if (registered !== null) throw new Error('the plugin must not occupy the sidebar without its core services')
  } finally {
    console.error = originalError
  }
})

check('follows the open conversation into its own project', () => {
  const text = renderScenario('follow', { services: makeServices({ current: 's4' }) })
  if (!text.includes('other session')) throw new Error('open session missing from the list')
  if (text.includes('root session')) throw new Error('list stayed on the previous project')
})

check('stays on its project after the open session is archived', () => {
  const services = makeServices({ current: 's1' })
  const rows = services.sessions.list.getSnapshot().byId
  // Make another project the most active one, so a fallback would visibly jump.
  rows.s1.updatedAt = 100
  rows.s4.updatedAt = 9000
  const app = mount(services)
  const first = app.render()
  if (!first.includes('root session')) throw new Error('did not open on the session project')
  // Archiving the open session makes the host clear its main view.
  rows.s1.retainedBy = {}
  services.workspaces.list.getSnapshot().archivedSessionIds.push('s1')
  const second = app.render()
  if (!second.includes('demo')) throw new Error('jumped away after archiving: ' + second)
  if (second.includes('other session')) throw new Error('fell back to the most active project')
})

check('puts the default workspace first in the switcher', () => {
  storage.clear()
  const services = makeServices()
  const snapshot = services.workspaces.list.getSnapshot()
  snapshot.items.push({
    workspaceId: 'w-default',
    path: 'C:\\Users\\PC\\Documents\\deepseek-harness\\default-workspace',
    title: 'default-workspace',
    sessionIds: ['s5'],
    createdAt: '2026-11-04T00:00:00.000Z',
    updatedAt: '2026-11-04T00:00:00.000Z',
  })
  services.sessions.list.getSnapshot().byId.s5 = session('s5', 'default session', 1)
  const text = renderScenario('default-first', { services })
  if (!text.includes('default-workspace')) throw new Error('default workspace is not the shown project: ' + text)
})

check('renders when no workspace is registered', () => {
  const services = makeServices()
  services.workspaces = { list: storeOf({ items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }) }
  renderScenario('empty', { services })
})

check('renders without the optional section scroller hook', () => {
  renderScenario('no-scroller', { props: { useSectionScroller: undefined } })
})

check('renders without the session status hook', () => {
  renderScenario('no-status', { props: { useSessionStatus: undefined } })
})

// ------------------------------------------------------------------ grouping

const withWorkspace = (services, workspace, sessionRow) => {
  services.workspaces.list.getSnapshot().items.push(workspace)
  if (sessionRow) services.sessions.list.getSnapshot().byId[sessionRow.id] = sessionRow
}

const workspace = (id, path, title, sessionIds, stamp) => ({
  workspaceId: id,
  path,
  title,
  sessionIds,
  createdAt: stamp,
  updatedAt: stamp,
})

check('merges a code tree into its project', () => {
  storage.clear()
  const text = renderScenario('code-merge')
  if (!text.includes('root session')) throw new Error('project session missing')
  if (!text.includes('code session')) throw new Error('code tree is not merged into its project')
})

check('merges a project-* folder into its parent', () => {
  storage.clear()
  const services = makeServices()
  withWorkspace(services, workspace('w-tools', 'D:\\project\\demo\\project-tools', 'project-tools', ['s6'], '2026-11-05T00:00:00.000Z'))
  services.sessions.list.getSnapshot().byId.s6 = session('s6', 'tools session', 1500)
  const text = renderScenario('project-child', { services })
  if (!text.includes('tools session')) throw new Error('project-* child not merged into its parent: ' + text)
})

check('keeps a container folder separate from the projects below it', () => {
  storage.clear()
  const services = makeServices()
  withWorkspace(services, workspace('w-container', 'D:\\project', 'project', ['s7'], '2026-11-06T00:00:00.000Z'))
  services.sessions.list.getSnapshot().byId.s7 = session('s7', 'container session', 9000)
  const text = renderScenario('container', { services })
  if (!text.includes('container session')) throw new Error('container project is not shown')
  if (text.includes('root session')) throw new Error('container absorbed the projects below it: ' + text)
})

check('a stored rule merges two projects', () => {
  storage.clear()
  storage.set('dsh-project-scope:project-rules', JSON.stringify({ 'd:\\project\\other': 'D:\\project\\demo' }))
  const text = renderScenario('rule-merge')
  if (!text.includes('root session') || !text.includes('other session')) {
    throw new Error('stored rule did not merge the projects: ' + text)
  }
  storage.clear()
})

check('a stored rule detaches a code tree', () => {
  storage.clear()
  storage.set('dsh-project-scope:project-rules', JSON.stringify({
    'd:\\project\\demo\\code\\project-demo': 'D:\\project\\demo\\code\\project-demo',
  }))
  const services = makeServices()
  // s2 belongs to both fixtures; give it to the code tree only so the split shows.
  services.workspaces.list.getSnapshot().items[0].sessionIds = ['s1']
  const text = renderScenario('rule-detach', { services })
  if (text.includes('code session')) throw new Error('detached tree still rendered under its parent: ' + text.slice(-300))
  if (!text.includes('root session')) throw new Error('parent project lost its own session: ' + text.slice(-300))
  storage.clear()
})

check('opens the assignment panel and lists members', () => {
  storage.clear()
  const app = mount(makeServices())
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  // The locale stub returns keys, so the panel is found by its key, not by text.
  const entry = findBy(app.renderTree(), (node) => hasClass(node, 'psx-ghost') && collectText(node).join('').includes('scopeTitle'))
  clickNode(entry, 'assignment entry')
  const tree = app.renderTree()
  const text = collectText(tree).join(' | ')
  if (!text.includes('scopeTitle')) throw new Error('assignment panel did not render: ' + text.slice(-300))
  const member = findBy(tree, (node) => hasClass(node, 'psx-scope-path'))
  if (member === null) throw new Error('member paths missing from the assignment panel')
  const mergeButton = findBy(tree, (node) => hasClass(node, 'psx-merge'))
  if (mergeButton === null) throw new Error('merge action missing from the assignment panel')
})

check('moves a session into another project', () => {
  storage.clear()
  const app = mount(makeServices())
  const row = findBy(app.renderTree(), (node) => hasClass(node, 'psx-row') && node.props.title === 'root session')
  if (row === null) throw new Error('session row not found')
  const actions = findAll(row, (node) => hasClass(node, 'psx-icon-btn'))
  clickNode(actions[actions.length - 1], 'more actions')
  const assign = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeSessionAssign')
  clickNode(assign, 'assign entry')
  const target = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('').includes('other'))
  if (target === null) throw new Error('target project missing from the session picker')
  clickNode(target, 'target project')
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('root session')) throw new Error('session did not follow the assignment: ' + text.slice(-300))
})

check('renames a project from the assignment panel', () => {
  storage.clear()
  const app = mount(makeServices())
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-ghost') && collectText(node).join('').includes('scopeTitle')), 'assignment entry')
  const pencil = findBy(app.renderTree(), (node) => hasClass(node, 'psx-icon-btn') && String(node.props.title || '') === 'scopeRename')
  clickNode(pencil, 'rename project')
  const input = findBy(app.renderTree(), (node) => node.type === 'input' && String(node.props['aria-label'] || '') === 'scopeRename')
  if (input === null) throw new Error('rename input did not open')
  input.props.onChange({ target: { value: '我的工程' } })
  const fresh = findBy(app.renderTree(), (node) => node.type === 'input' && String(node.props['aria-label'] || '') === 'scopeRename')
  fresh.props.onKeyDown({ key: 'Enter', preventDefault() {} })
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('我的工程')) throw new Error('project title did not change: ' + text.slice(-300))
})

await acheck('commits a session rename when the field loses focus', async () => {
  storage.clear()
  const renames = []
  const services = makeServices()
  services.sessions.using = async (id, _options, operation) =>
    operation({ binding: { session: { rename: async (title) => { renames.push({ id, title }) } } } })
  const app = mount(services)
  const row = findBy(app.renderTree(), (node) => hasClass(node, 'psx-row') && node.props.title === 'root session')
  if (row === null) throw new Error('session row not found')
  row.props.onDoubleClick()
  let input = findBy(app.renderTree(), (node) => node.type === 'input' && String(node.props['aria-label'] || '') === 'renameTitle')
  if (input === null) throw new Error('double-click did not open the rename field')
  input.props.onChange({ target: { value: '重命名后的会话' } })
  input = findBy(app.renderTree(), (node) => node.type === 'input' && String(node.props['aria-label'] || '') === 'renameTitle')
  input.props.onBlur()
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (renames.length !== 1) throw new Error('blur did not commit the rename: ' + JSON.stringify(renames))
  if (renames[0].title !== '重命名后的会话') throw new Error('committed the wrong title: ' + renames[0].title)
  const text = collectText(app.renderTree()).join(' | ')
  if (text.includes('renameTitle')) throw new Error('the rename field is still open after blur')
})

check('renames the current project from the header menu', () => {
  storage.clear()
  const app = mount(makeServices())
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const rename = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeRename')
  if (rename === null) throw new Error('rename item missing from the project menu')
  clickNode(rename, 'rename item')
  const input = findBy(app.renderTree(), (node) => node.type === 'input' && node.props.className === 'psx-header-input')
  if (input === null) throw new Error('header rename input did not open')
  input.props.onChange({ target: { value: '改过的名字' } })
  const fresh = findBy(app.renderTree(), (node) => node.type === 'input' && node.props.className === 'psx-header-input')
  fresh.props.onKeyDown({ key: 'Enter', preventDefault() {} })
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('改过的名字')) throw new Error('header rename did not apply: ' + text.slice(-200))
})

await acheck('opens the project folder through the desktop files remote', async () => {
  storage.clear()
  const calls = []
  const services = makeServices()
  // The optional accessor is the primary path: a plugin that never declared
  // `remote` must not touch it as a property.
  services['remote.desktopFiles'] = {
    canOpen: async () => ({ ok: true, value: true }),
    open: async (request) => {
      calls.push(request)
      return { ok: true, value: { opened: true } }
    },
  }
  const app = mount(services)
  // The availability read starts on the first render, then settles in a microtask.
  app.renderTree()
  await new Promise((resolve) => setTimeout(resolve, 0))
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const item = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeReveal')
  if (item === null) throw new Error('reveal item missing from the project menu')
  clickNode(item, 'reveal')
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (calls.length !== 1) throw new Error('expected one desktopFiles.open call, got ' + calls.length)
  if (calls[0].action !== 'reveal') throw new Error('expected a reveal request: ' + JSON.stringify(calls[0]))
  if (calls[0].path !== 'D:\\project\\demo') throw new Error('wrong folder: ' + calls[0].path)
})

await acheck('falls back to opening the folder when reveal is refused', async () => {
  storage.clear()
  const calls = []
  const services = makeServices()
  services.remote = {
    desktopFiles: {
      canOpen: async () => ({ ok: true, value: true }),
      open: async (request) => {
        calls.push(request)
        return request.action === 'reveal'
          ? { ok: false, error: { code: 'gateway/bad-request', message: 'no file manager' } }
          : { ok: true, value: { opened: true } }
      },
    },
  }
  const app = mount(services)
  app.renderTree()
  await new Promise((resolve) => setTimeout(resolve, 0))
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const item = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeReveal')
  if (item === null) throw new Error('reveal item missing from the project menu')
  clickNode(item, 'reveal')
  await new Promise((resolve) => setTimeout(resolve, 0))
  if (calls.length !== 2) throw new Error('expected a reveal then an open, got ' + JSON.stringify(calls))
  if (calls[1].action !== undefined) throw new Error('the fallback must not ask for a reveal: ' + JSON.stringify(calls[1]))
  if (calls[1].path !== 'D:\\project\\demo') throw new Error('wrong fallback folder: ' + calls[1].path)
})

await acheck('hides the reveal action without a desktop files remote', async () => {
  storage.clear()
  const app = mount(makeServices())
  app.renderTree()
  await new Promise((resolve) => setTimeout(resolve, 0))
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const item = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeReveal')
  if (item !== null) throw new Error('the reveal item must stay hidden without the remote')
})

// Regression guard: reading an un-injected `remote` throws in cordis, and a throw
// inside the mount effect used to take the whole sidebar entry down with it.
await acheck('keeps rendering when reading the remote service throws', async () => {
  storage.clear()
  const services = makeServices()
  Object.defineProperty(services, 'remote', {
    configurable: true,
    get() {
      throw new Error('Cannot read service "remote": not injected')
    },
  })
  const app = mount(services)
  app.renderTree()
  await new Promise((resolve) => setTimeout(resolve, 0))
  const rendered = collectText(app.renderTree()).join(' | ')
  if (rendered.includes('render error')) throw new Error('panel fell into its error box: ' + rendered.slice(0, 200))
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const item = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeReveal')
  if (item !== null) throw new Error('the reveal item must stay hidden while the remote throws')
})

await acheck('removes a project registration without deleting anything', async () => {
  storage.clear()
  const deleted = []
  const services = makeServices()
  services.workspaces.delete = async (id) => { deleted.push(id) }
  const originalConfirm = globalThis.window.confirm
  globalThis.window.confirm = () => true
  try {
    const app = mount(services)
    clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
    const item = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeRemove')
    if (item === null) throw new Error('remove item missing from the project menu')
    clickNode(item, 'remove project')
    await new Promise((resolve) => setTimeout(resolve, 0))
  } finally {
    globalThis.window.confirm = originalConfirm
  }
  if (deleted.length !== 2) throw new Error('expected both member workspaces removed, got ' + JSON.stringify(deleted))
})

check('follows the folder again after clearing a session assignment', () => {
  storage.clear()
  const app = mount(makeServices())
  // assign s1 to the "other" project
  let row = findBy(app.renderTree(), (node) => hasClass(node, 'psx-row') && node.props.title === 'root session')
  let actions = findAll(row, (node) => hasClass(node, 'psx-icon-btn'))
  clickNode(actions[actions.length - 1], 'more actions')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeSessionAssign'), 'assign')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('').includes('other')), 'target project')
  const afterAssign = collectText(app.renderTree()).join(' | ')
  if (!afterAssign.includes('other session') || !afterAssign.includes('root session')) {
    throw new Error('assignment did not move the session: ' + afterAssign.slice(-200))
  }
  // clear it again: the row menu should now offer "follow its folder"
  row = findBy(app.renderTree(), (node) => hasClass(node, 'psx-row') && node.props.title === 'root session')
  actions = findAll(row, (node) => hasClass(node, 'psx-icon-btn'))
  clickNode(actions[actions.length - 1], 'more actions')
  const follow = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeSessionFollow')
  if (follow === null) throw new Error('follow item missing after an assignment')
  clickNode(follow, 'follow folder')
  const afterClear = collectText(app.renderTree()).join(' | ')
  if (afterClear.includes('other session')) throw new Error('stayed on the assigned project: ' + afterClear.slice(-200))
  if (!afterClear.includes('root session')) throw new Error('did not follow the session back to its folder')
})

// ------------------------------------------------------- upgrade features

const defaultWorkspacePath = 'C:\\Users\\PC\\Documents\\deepseek-harness\\default-workspace'

function withDefaultAndThird(services) {
  const snapshot = services.workspaces.list.getSnapshot()
  snapshot.items.push(workspace('w-default', defaultWorkspacePath, 'default-workspace', ['s5'], '2026-11-04T00:00:00.000Z'))
  snapshot.items.push(workspace('w-third', 'D:\\project\\third', 'third', ['s6'], '2026-11-05T00:00:00.000Z'))
  services.sessions.list.getSnapshot().ids.push('s5', 's6')
  services.sessions.list.getSnapshot().byId.s5 = session('s5', 'default session', 100)
  services.sessions.list.getSnapshot().byId.s6 = session('s6', 'third session', 2500)
  return snapshot
}

function sessionRowTitles(app) {
  return findAll(app.renderTree(), (node) => hasExactClass(node, 'psx-row') && typeof node.props.title === 'string')
    .map((node) => node.props.title)
}

function findSessionRow(app, title) {
  const row = findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-row') && node.props.title === title)
  if (row === null) throw new Error('session row not found: ' + title)
  return row
}

function findProjectRow(app, path) {
  const row = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-row') && node.props.title === path)
  if (row === null) throw new Error('project row not found: ' + path)
  return row
}

check('shows ungrouped sessions as a selectable project bucket', () => {
  storage.clear()
  const services = makeServices()
  const snapshot = services.sessions.list.getSnapshot()
  snapshot.ids.push('loose')
  snapshot.byId.loose = session('loose', 'loose session', 1200)
  const app = mount(services)
  app.renderTree()
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  const ungrouped = findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-row') && collectText(node).join('').includes('switcherUngrouped'))
  if (ungrouped === null) throw new Error('ungrouped project row is missing')
  clickNode(ungrouped, 'ungrouped project')
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('loose session')) throw new Error('ungrouped session is not visible: ' + text.slice(-300))
})

await acheck('removing a project leaves its sessions visible under Ungrouped', async () => {
  storage.clear()
  const services = makeServices()
  services.workspaces.delete = async (id) => {
    const snapshot = services.workspaces.list.getSnapshot()
    const index = snapshot.items.findIndex((item) => item.workspaceId === id)
    if (index !== -1) snapshot.items.splice(index, 1)
  }
  const originalConfirm = globalThis.window.confirm
  globalThis.window.confirm = () => true
  try {
    const app = mount(services)
    clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
    clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-item') && collectText(node).join('') === 'scopeRemove'), 'remove')
    await tick()
    await tick()
    const text = collectText(app.renderTree()).join(' | ')
    if (!text.includes('switcherUngrouped')) throw new Error('removed project did not fall back to Ungrouped: ' + text.slice(-400))
    if (!text.includes('root session')) throw new Error('sessions disappeared after removing their project: ' + text.slice(-400))
  } finally {
    globalThis.window.confirm = originalConfirm
  }
})

await acheck('adds a project from the empty state', async () => {
  storage.clear()
  const services = makeServices()
  const emptySessions = { ids: [], byId: {}, phase: 'ready', projectionsBySession: {} }
  const emptyWorkspaces = { items: [], archivedSessionIds: [], pinnedSessionIds: [], state: 'idle', phase: 'ready', error: null }
  services.sessions.list = storeOf(emptySessions)
  services.workspaces.list = storeOf(emptyWorkspaces)
  const calls = []
  services.uiWorkspace.pickDirectory = async () => 'D:\\project\\newproj'
  services.workspaces.create = async ({ path }) => {
    const row = workspace('w-new', path, 'newproj', [], '2026-12-28T00:00:00.000Z')
    emptyWorkspaces.items.push(row)
    return row
  }
  services.uiWorkspace.startSession = (id) => { calls.push(id) }
  const app = mount(services)
  const addButton = findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-btn-primary') && collectText(node).join('').includes('addProject'))
  if (addButton === null) throw new Error('empty state lacks an Add project button')
  clickNode(addButton, 'add project')
  await tick()
  await tick()
  if (calls[0] !== 'w-new') throw new Error('new workspace session was not started: ' + JSON.stringify(calls))
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('newproj')) throw new Error('new project is not shown: ' + text.slice(-300))
})

check('maps plan-review and failed completion statuses correctly', () => {
  storage.clear()
  const services = makeServices()
  const statuses = new Map([
    ['s1', { pendingInteraction: { kind: 'plan-review' }, running: false, completionUnread: false, completionFailed: false }],
    ['s2', { pendingInteraction: undefined, running: false, completionUnread: true, completionFailed: true }],
  ])
  const app = mount(services, { useSessionStatus: (selector) => selector(statuses) })
  const tree = app.renderTree()
  const pending = findBy(tree, (node) => hasExactClass(node, 'psx-status-pending') && node.props.title === 'statusPlan')
  if (pending === null) throw new Error('plan-review row is not labelled as a plan review')
  const failed = findBy(tree, (node) => hasExactClass(node, 'psx-status-failed') && node.props.title === 'statusFailed')
  if (failed === null) throw new Error('failed completion has no failure indicator')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  const dot = findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-dot-pending') && node.props.title === 'statusPlan')
  if (dot === null) throw new Error('project-level pending dot lost the plan-review label')
})

check('session sorting switches modes, moves from the keyboard and restores', () => {
  storage.clear()
  const services = makeServices()
  addDemoSession(services, 0, 's5', 'extra session', 1500)
  const app = mount(services)
  let titles = sessionRowTitles(app)
  if (JSON.stringify(titles) !== JSON.stringify(['root session', 'code session', 'extra session'])) {
    throw new Error('unexpected recent order: ' + JSON.stringify(titles))
  }
  pressAltArrow(findSessionRow(app, 'extra session'), 'ArrowUp')
  titles = sessionRowTitles(app)
  if (JSON.stringify(titles) !== JSON.stringify(['root session', 'extra session', 'code session'])) {
    throw new Error('keyboard reorder did not move the row: ' + JSON.stringify(titles))
  }
  let sortButton = findBy(app.renderTree(), (node) => hasClass(node, 'psx-sort-btn'))
  if (!collectText(sortButton).join('').includes('sortManual')) throw new Error('manual mode was not shown after the first reorder')
  const saved = JSON.parse(storage.get('dsh-project-scope:order:v1'))
  if (saved.sessions['d:\\project\\demo'].mode !== 'manual') throw new Error('manual order was not persisted')
  clickNode(sortButton, 'sort recent')
  titles = sessionRowTitles(app)
  if (JSON.stringify(titles) !== JSON.stringify(['root session', 'code session', 'extra session'])) {
    throw new Error('recent mode did not restore activity order: ' + JSON.stringify(titles))
  }
  sortButton = findBy(app.renderTree(), (node) => hasClass(node, 'psx-sort-btn'))
  if (!collectText(sortButton).join('').includes('sortRecent')) throw new Error('recent sort mode was not shown')
  clickNode(sortButton, 'sort manual')
  titles = sessionRowTitles(app)
  if (JSON.stringify(titles) !== JSON.stringify(['root session', 'extra session', 'code session'])) {
    throw new Error('manual order was not restored: ' + JSON.stringify(titles))
  }
})

check('project sorting keeps the default first and favorites above ordinary rows', () => {
  storage.clear()
  storage.set('dsh-project-scope:favorites', JSON.stringify([{ key: 'd:\\project\\other', at: 1 }]))
  const services = makeServices()
  withDefaultAndThird(services)
  const app = mount(services)
  app.renderTree()
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  let paths = projectRows(app)
  const expectedRecent = [defaultWorkspacePath, 'D:\\project\\other', 'D:\\project\\demo', 'D:\\project\\third']
  if (JSON.stringify(paths) !== JSON.stringify(expectedRecent)) throw new Error('unexpected recent project order: ' + JSON.stringify(paths))
  pressAltArrow(findProjectRow(app, 'D:\\project\\third'), 'ArrowUp')
  paths = projectRows(app)
  const expectedManual = [defaultWorkspacePath, 'D:\\project\\other', 'D:\\project\\third', 'D:\\project\\demo']
  if (JSON.stringify(paths) !== JSON.stringify(expectedManual)) throw new Error('project keyboard reorder failed: ' + JSON.stringify(paths))
  if (!collectText(findBy(app.renderTree(), (node) => hasClass(node, 'psx-menu-sort'))).join('').includes('sortManual')) {
    throw new Error('project manual mode was not shown')
  }
  // A favorite cannot be moved above the default workspace or into the ordinary tier.
  pressAltArrow(findProjectRow(app, 'D:\\project\\other'), 'ArrowUp')
  paths = projectRows(app)
  if (JSON.stringify(paths) !== JSON.stringify(expectedManual)) throw new Error('favorite tier was crossed: ' + JSON.stringify(paths))
})

check('renders three-line drag handles only where reordering is allowed', () => {
  storage.clear()
  const services = makeServices()
  withDefaultAndThird(services)
  let app = mount(services)
  app.renderTree()
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-switcher')), 'switcher')
  const demoRow = findProjectRow(app, 'D:\\project\\demo')
  const otherRow = findProjectRow(app, 'D:\\project\\other')
  const defaultRow = findProjectRow(app, defaultWorkspacePath)
  const demoGrip = findAll(demoRow, (node) => hasExactClass(node, 'psx-grip'))
  if (demoGrip.length !== 1) throw new Error('ordinary project lacks one drag handle')
  if (findAll(otherRow, (node) => hasExactClass(node, 'psx-grip')).length !== 1) throw new Error('favorite project lacks one drag handle')
  if (findAll(defaultRow, (node) => hasExactClass(node, 'psx-grip')).length !== 0) throw new Error('default project must not be draggable')
  const svg = findAll(demoGrip[0], (node) => node.type === 'svg')[0]
  if (!svg || svg.children.length !== 3) throw new Error('drag handle is not drawn with three lines')
  if (demoRow.props['data-psx-drag-row'] !== 'd:\\project\\demo') throw new Error('project row lacks drag data')
  if (defaultRow.props['data-psx-drag-row'] !== undefined) throw new Error('default project row must not be a drop target')

  storage.clear()
  app = mount(makeServices())
  const rootRow = findSessionRow(app, 'root session')
  if (findAll(rootRow, (node) => hasExactClass(node, 'psx-grip')).length !== 1) throw new Error('ordinary session lacks a drag handle')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-ghost') && collectText(node).join('').includes('showArchived')), 'show archived')
  const archivedRow = findSessionRow(app, 'archived session')
  if (findAll(archivedRow, (node) => hasExactClass(node, 'psx-grip')).length !== 0) throw new Error('archived session must not be draggable')
})

check('renders search, diagnostics and multi-folder assignment entry points', () => {
  storage.clear()
  const services = makeServices()
  services.workspaces.list.getSnapshot().items[0].defaultEnvironmentId = 'e1'
  services.workspaces.environments = storeOf([{
    environmentId: 'e1',
    resources: [
      { kind: 'dir', path: 'D:\\project\\demo' },
      { kind: 'dir', path: 'D:\\shared\\assets' },
    ],
  }])
  const edited = []
  services.uiWorkspace.editProject = (id) => { edited.push(id) }
  const app = mount(services)
  let tree = app.renderTree()
  if (findBy(tree, (node) => hasClass(node, 'psx-search') && node.props.placeholder === 'searchSessions') === null) {
    throw new Error('session search input is missing')
  }
  if (findBy(tree, (node) => hasClass(node, 'psx-sort-btn')) === null) throw new Error('session sort mode button is missing')
  clickNode(findBy(tree, (node) => hasClass(node, 'psx-switcher')), 'switcher')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-ghost') && collectText(node).join('').includes('scopeTitle')), 'assignment')
  tree = app.renderTree()
  const dir = findBy(tree, (node) => hasClass(node, 'psx-scope-dir') && collectText(node).join('').includes('shared\\assets'))
  if (dir === null) throw new Error('extra workspace directory is missing from the assignment panel')
  const editButton = findBy(tree, (node) => hasExactClass(node, 'psx-icon-btn') && node.props.title === 'editProject')
  if (editButton === null) throw new Error('folder management button is missing')
  clickNode(editButton, 'edit folders')
  if (edited[0] !== 'w-root') throw new Error('folder management opened the wrong workspace: ' + JSON.stringify(edited))

  clickNode(findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-icon-btn') && node.props.title === 'scopeBack'), 'back')
  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-diag-btn')), 'diagnostics')
  tree = app.renderTree()
  const text = collectText(tree).join(' | ')
  if (!text.includes('diagnosticsTitle')) throw new Error('diagnostics panel did not open')
  if (!text.includes('diagCopy') || !text.includes('exportBackup') || !text.includes('resetSorts')) {
    throw new Error('diagnostics actions are incomplete')
  }
})

await acheck('shows a visible error and keeps editing when a session rename is refused', async () => {
  storage.clear()
  const services = makeServices()
  services.sessions.using = async (id, _options, operation) => operation({
    binding: { session: { rename: async () => ({ ok: false, error: { message: 'refused' } }) } },
  })
  const app = mount(services)
  const row = findSessionRow(app, 'root session')
  row.props.onDoubleClick({ preventDefault() {}, target: row, currentTarget: row })
  let input = findBy(app.renderTree(), (node) => node.type === 'input' && node.props['aria-label'] === 'renameTitle')
  if (input === null) throw new Error('double-click did not open the rename input')
  input.props.onChange({ target: { value: 'nope' } })
  input = findBy(app.renderTree(), (node) => node.type === 'input' && node.props['aria-label'] === 'renameTitle')
  input.props.onBlur()
  await tick()
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('renameFailed')) throw new Error('refused rename was silent: ' + text.slice(-300))
  if (findBy(app.renderTree(), (node) => node.type === 'input' && node.props['aria-label'] === 'renameTitle') === null) {
    throw new Error('rename editor closed even though the write failed')
  }
})

await acheck('shows a visible error when pinning is refused', async () => {
  storage.clear()
  const services = makeServices()
  services.uiWorkspace.pinSession = async () => { throw new Error('denied') }
  const app = mount(services)
  const row = findSessionRow(app, 'code session')
  const pin = findAll(row, (node) => hasExactClass(node, 'psx-icon-btn'))
    .find((node) => node.props.title === 'pin' || node.props.title === 'unpin')
  if (!pin) throw new Error('pin button missing')
  clickNode(pin, 'pin')
  await tick()
  const text = collectText(app.renderTree()).join(' | ')
  if (!text.includes('pinFailed')) throw new Error('refused pin was silent: ' + text.slice(-300))
})

check('binds native session context menus with the clicked row target', () => {
  storage.clear()
  const seen = []
  const app = mount(makeServices(), {
    useContextMenu: () => ({
      getTriggerProps(target, handlers) {
        seen.push(target)
        return {
          ...(handlers || {}),
          'data-ctx-kind': target && target.kind,
          'data-ctx-id': target && target.value ? target.value.sessionId : null,
        }
      },
    }),
  })
  const root = findSessionRow(app, 'root session')
  if (root.props['data-ctx-kind'] !== 'session' || root.props['data-ctx-id'] !== 's1') {
    throw new Error('session row did not receive the native context-menu trigger: ' + JSON.stringify(root.props))
  }
  if (typeof root.props.onKeyDown !== 'function' || typeof root.props.onContextMenu !== 'function') {
    throw new Error('native context-menu trigger dropped the row handlers')
  }
  if (!seen.some((target) => target && target.kind === 'session' && target.value && target.value.sessionId === 's1' && target.value.displayTitle === 'root session')) {
    throw new Error('native context-menu target is wrong: ' + JSON.stringify(seen))
  }

  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-ghost') && collectText(node).join('').includes('showArchived')), 'show archived')
  const archived = findSessionRow(app, 'archived session')
  if (archived.props['data-ctx-kind'] !== 'session' || archived.props['data-ctx-id'] !== 's3') {
    throw new Error('archived session row lost the native context-menu trigger')
  }
})

await acheck('permission gating hides denied session, workspace and global actions', async () => {
  storage.clear()
  const services = makeServices()
  services.remoteAccess = makeRemoteAccess({
    deny: [
      'session:s1:workspace/unpinSession',
      'session:s2:workspace/pinSession',
      'session:s2:workspace/archiveSession',
      'session:s2:session/rename',
      'session:s2:session/fork',
      'workspace:w-code:workspace/delete',
      'workspace:w-root:session/create',
      'global::directoryPicker/pick',
      'global::desktopFiles/open',
    ],
  })
  services.uiWorkspace.pickDirectory = async () => ''
  services.workspaces.create = async () => ({})
  services.workspaces.delete = async () => true
  services.remote = {
    desktopFiles: {
      canOpen: async () => ({ ok: true, value: true }),
      open: async () => ({ ok: true, value: { opened: true } }),
    },
  }
  const app = mount(services)
  app.renderTree()
  await new Promise((resolve) => setTimeout(resolve, 0))

  const rootRow = findSessionRow(app, 'root session')
  const unpin = findAll(rootRow, (node) => hasExactClass(node, 'psx-icon-btn'))
    .find((node) => node.props.title === 'unpin' || node.props.title === 'pin')
  if (unpin) throw new Error('unpin control rendered without workspace/unpinSession')
  if (findAll(rootRow, (node) => hasClass(node, 'psx-pin-mark')).length !== 1) {
    throw new Error('static pin marker disappeared with the unpin action')
  }

  const codeRow = findSessionRow(app, 'code session')
  clickNode(findAll(codeRow, (node) => hasExactClass(node, 'psx-icon-btn')).find((node) => node.props.title === 'more'), 'row menu')
  const rowMenu = findBy(app.renderTree(), (node) => hasClass(node, 'psx-rowmenu'))
  if (!rowMenu) throw new Error('row menu did not open')
  const labels = menuLabels(rowMenu)
  for (const hidden of ['pin', 'unpin', 'rename', 'fork', 'archive']) {
    if (labels.includes(hidden)) throw new Error('denied session action still in the row menu: ' + hidden + ' -> ' + JSON.stringify(labels))
  }
  for (const local of ['copyId', 'scopeSessionAssign', 'moveUp', 'moveDown']) {
    if (!labels.includes(local)) throw new Error('local action disappeared with denied Host actions: ' + local + ' -> ' + JSON.stringify(labels))
  }

  clickNode(findBy(app.renderTree(), (node) => hasClass(node, 'psx-manage')), 'project menu')
  const projectMenu = findBy(app.renderTree(), (node) => hasClass(node, 'psx-projectmenu'))
  if (!projectMenu) throw new Error('project menu did not open')
  const projectLabels = menuLabels(projectMenu)
  for (const hidden of ['addProject', 'scopeRemove', 'scopeReveal']) {
    if (projectLabels.includes(hidden)) throw new Error('denied project action still in the menu: ' + hidden + ' -> ' + JSON.stringify(projectLabels))
  }
  if (!projectLabels.includes('scopeTitle') || !projectLabels.includes('diagnosticsOpen')) {
    throw new Error('local project actions disappeared with denied Host actions: ' + JSON.stringify(projectLabels))
  }

  const headerNew = findBy(app.renderTree(), (node) => hasClass(node, 'psx-newinline'))
  const footerNew = findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-new'))
  if (headerNew) throw new Error('duplicate new-session control is still in the header')
  if (!footerNew || !footerNew.props.disabled) throw new Error('new-session control stayed enabled without session/create')
  if (footerNew.props.title !== 'newSessionDenied') throw new Error('wrong disabled tooltip: ' + footerNew.props.title)
})

check('a grouped project without a primary workspace can still create a session', () => {
  storage.clear()
  const services = makeServices({ current: 's2' })
  const snapshot = services.workspaces.list.getSnapshot()
  // Drop the workspace that sits at the group root so "demo" has members but no
  // primaryWorkspaceId (the shape of code/project-* project trees in practice).
  snapshot.items = snapshot.items.filter((item) => item.workspaceId !== 'w-root')
  services.sessions.list.getSnapshot().ids = services.sessions.list.getSnapshot().ids.filter((id) => id !== 's1')
  delete services.sessions.list.getSnapshot().byId.s1
  const started = []
  services.uiWorkspace.startSession = (id) => { started.push(id) }
  const app = mount(services)
  app.renderTree()
  const newButton = findBy(app.renderTree(), (node) => hasExactClass(node, 'psx-new'))
  if (!newButton) throw new Error('the footer new-session button is missing')
  if (newButton.props.disabled) throw new Error('new-session button disabled for a grouped project: ' + newButton.props.title)
  if (newButton.props.title !== 'newSession') throw new Error('new-session tooltip is misleading: ' + newButton.props.title)
  if (findBy(app.renderTree(), (node) => hasClass(node, 'psx-newinline'))) throw new Error('header plus duplicates the footer button')
  clickNode(newButton, 'new session')
  if (started.length !== 1 || started[0] !== 'w-code') throw new Error('new session did not use the project member workspace: ' + JSON.stringify(started))
})

if (failures.length > 0) {
  console.error('\n' + failures.length + ' scenario(s) failed:')
  for (const failure of failures) console.error('  - ' + failure)
  process.exit(1)
}
console.log('\nall scenarios passed')
