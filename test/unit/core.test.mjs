import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const load = (rel) => require(path.join(root, 'src', rel))

const paths = load('core/paths.js')
const grouping = load('core/grouping.js')
const ordering = load('core/ordering.js')
const status = load('core/status.js')
const storage = load('core/storage.js')
const diagnostics = load('core/diagnostics.js')
const drag = load('core/drag.js')
const search = load('core/search.js')
const compat = load('core/compat.js')
const version = load('core/version.js')
const en = load('client/i18n/en.js')
const zh = load('client/i18n/zh.js')

class MemoryStorage {
  constructor() { this.map = new Map() }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
}

const workspace = (workspaceId, dirPath, title, sessionIds, extra = {}) => ({
  workspaceId,
  path: dirPath,
  title,
  sessionIds,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-01T00:00:00.000Z',
  ...extra,
})

const session = (id, updatedAt, extra = {}) => ({
  id,
  title: id,
  displayTitle: id,
  updatedAt,
  blank: false,
  pinned: false,
  archived: false,
  ...extra,
})

test('paths preserve Windows and POSIX styles and apply only the code / project rules', () => {
  assert.equal(paths.normalizePath('D:\\project\\demo\\'), 'D:\\project\\demo')
  assert.equal(paths.normalizePath('/home/me/demo/'), '/home/me/demo')
  assert.equal(paths.baseName('D:\\project\\demo'), 'demo')
  assert.equal(paths.baseName('/home/me/demo'), 'demo')
  assert.equal(paths.shortPath('D:\\project\\demo'), 'project\\demo')
  assert.equal(paths.shortPath('/home/me/demo'), 'me/demo')
  assert.equal(paths.guessRoot('D:\\project\\demo\\code\\project-demo'), 'D:\\project\\demo')
  assert.equal(paths.guessRoot('/home/me/demo/code/tree'), '/home/me/demo')
  assert.equal(paths.guessRoot('D:\\project\\demo\\project-tools'), 'D:\\project\\demo')
  assert.equal(paths.guessRoot('D:\\project\\demo\\other'), 'D:\\project\\demo\\other')
  assert.equal(paths.resolveRoot('D:\\project\\demo\\code\\tree', { 'd:\\project\\demo': 'D:\\merged' }), 'D:\\merged')
  assert.equal(paths.isDefaultWorkspace({ path: 'C:\\x\\default-workspace', title: 'whatever' }), true)
})

test('grouping creates virtual projects, folds code trees and keeps container folders separate', () => {
  const workspaces = [
    { id: 'w1', title: 'demo', path: 'D:\\project\\demo', directories: ['D:\\project\\demo'], sessionIds: ['s1'] },
    { id: 'w2', title: 'code', path: 'D:\\project\\demo\\code\\tree', directories: ['D:\\project\\demo\\code\\tree'], sessionIds: ['s2'] },
    { id: 'w3', title: 'other', path: 'D:\\project\\demo\\other', directories: ['D:\\project\\demo\\other'], sessionIds: ['s3'] },
    { id: 'w4', title: 'project', path: 'D:\\project', directories: ['D:\\project'], sessionIds: ['s4'] },
  ]
  const projects = grouping.groupProjects({
    workspaces,
    sessionIds: ['s1', 's2', 's3', 's4'],
    rules: {},
    sessionRules: {},
    titles: {},
  })
  const byKey = new Map(projects.map((project) => [project.key, project]))
  assert.equal(byKey.get('d:\\project\\demo').sessionIds.join(','), 's1,s2')
  assert.equal(byKey.get('d:\\project\\demo').members.length, 2)
  assert.equal(byKey.get('d:\\project\\demo\\other').sessionIds.join(','), 's3')
  assert.equal(byKey.get('d:\\project').sessionIds.join(','), 's4')
  assert.equal(byKey.get('d:\\project\\demo').isDefault, false)
})

test('grouping keeps extra workspace directories and resolves session assignments', () => {
  const workspaces = [
    { id: 'w1', title: 'a', path: 'D:\\work\\a', directories: ['D:\\work\\a', 'D:\\shared\\assets'], sessionIds: ['s1', 's2'] },
    { id: 'w2', title: 'b', path: 'D:\\work\\b', directories: ['D:\\work\\b'], sessionIds: ['s3'] },
  ]
  const projects = grouping.groupProjects({
    workspaces,
    sessionIds: ['s1', 's2', 's3'],
    rules: {},
    sessionRules: { s2: 'D:\\work\\b' },
    titles: {},
  })
  const a = projects.find((project) => project.key === 'd:\\work\\a')
  const b = projects.find((project) => project.key === 'd:\\work\\b')
  assert.deepEqual(a.members[0].directories, ['D:\\work\\a', 'D:\\shared\\assets'])
  assert.deepEqual(a.sessionIds, ['s1'])
  assert.deepEqual([...b.sessionIds].sort(), ['s2', 's3'])
})

test('ungrouped sessions become a visible bucket and are not absorbed into projects', () => {
  const workspaces = [
    { id: 'w1', title: 'a', path: 'D:\\work\\a', directories: ['D:\\work\\a'], sessionIds: ['s1'] },
  ]
  const projects = grouping.groupProjects({
    workspaces,
    sessionIds: ['s1', 'loose', 'moved'],
    rules: {},
    sessionRules: { moved: 'D:\\work\\a' },
    titles: {},
  })
  const ungrouped = projects.find((project) => project.isUngrouped)
  assert.ok(ungrouped)
  assert.equal(ungrouped.key, '')
  assert.deepEqual(ungrouped.sessionIds, ['loose'])
  assert.deepEqual(projects.find((project) => project.key === 'd:\\work\\a').sessionIds, ['s1', 'moved'])
})

test('workspace rows read environments when available and fall back to path', () => {
  const snapshot = {
    items: [
      workspace('w1', 'D:\\work\\a', 'a', ['s1'], { defaultEnvironmentId: 'e1' }),
      workspace('w2', 'D:\\work\\b', 'b', ['s2'], { defaultEnvironmentId: 'e2' }),
    ],
  }
  const rows = grouping.workspaceRows(snapshot, [
    { environmentId: 'e1', resources: [{ kind: 'dir', path: 'D:\\work\\a' }, { kind: 'dir', path: 'D:\\extra' }] },
  ])
  assert.deepEqual(rows[0].directories, ['D:\\work\\a', 'D:\\extra'])
  assert.deepEqual(rows[1].directories, ['D:\\work\\b'])
})

test('recent project order puts default first, then favorites, then activity', () => {
  const projects = [
    { key: 'a', path: 'D:\\a', title: 'a', sessionIds: ['s1'] },
    { key: 'b', path: 'D:\\b', title: 'b', sessionIds: ['s2'] },
    { key: 'd', path: 'D:\\d', title: 'd', sessionIds: ['s3'], isDefault: true },
    { key: 'f', path: 'D:\\f', title: 'f', sessionIds: ['s4'] },
  ]
  const activity = new Map([['a', 10], ['b', 50], ['d', 5], ['f', 30]])
  const ordered = ordering.orderProjects(projects, {
    mode: 'recent',
    favorites: [{ key: 'f', at: 100 }],
    activityOf: activity,
  })
  assert.deepEqual(ordered.map((p) => p.key), ['d', 'f', 'b', 'a'])
})

test('manual project order keeps tiers, allows favorites to reorder and puts missing entries first', () => {
  const projects = [
    { key: 'a', path: 'D:\\a', title: 'a', sessionIds: ['s1'] },
    { key: 'b', path: 'D:\\b', title: 'b', sessionIds: ['s2'] },
    { key: 'c', path: 'D:\\c', title: 'c', sessionIds: ['s5'] },
    { key: 'd', path: 'D:\\d', title: 'd', sessionIds: ['s3'], isDefault: true },
    { key: 'f', path: 'D:\\f', title: 'f', sessionIds: ['s4'] },
    { key: '', path: '', title: '', sessionIds: ['loose'], isUngrouped: true },
  ]
  const activity = new Map([['a', 10], ['b', 50], ['c', 80], ['d', 5], ['f', 30]])
  const ordered = ordering.orderProjects(projects, {
    mode: 'manual',
    favorites: [{ key: 'f', at: 100 }],
    activityOf: activity,
    savedIds: ['b', 'a', 'f', 'd'],
  })
  // c is new and goes to the top of the ordinary tier; default remains first and ungrouped last.
  assert.deepEqual(ordered.map((p) => p.key), ['d', 'f', 'c', 'b', 'a', ''])
})

test('project drag cannot cross tiers and favorites stay above ordinary projects', () => {
  const projects = [
    { key: 'd', path: 'D:\\d', title: 'd', sessionIds: ['s3'], isDefault: true },
    { key: 'f', path: 'D:\\f', title: 'f', sessionIds: ['s4'] },
    { key: 'a', path: 'D:\\a', title: 'a', sessionIds: ['s1'] },
    { key: 'b', path: 'D:\\b', title: 'b', sessionIds: ['s2'] },
  ]
  const favorites = [{ key: 'f', at: 100 }]
  const ordered = ordering.orderProjects(projects, {
    mode: 'recent',
    favorites,
    activityOf: new Map([['a', 20], ['b', 10], ['f', 30], ['d', 0]]),
  })
  assert.deepEqual(ordered.map((p) => p.key), ['d', 'f', 'a', 'b'])
  const saved = ordering.seedProjectOrder(ordered)
  const moved = ordering.moveId(saved, 'b', 'a', 'before')
  const manual = ordering.orderProjects(projects, { mode: 'manual', favorites, activityOf: new Map(), savedIds: moved })
  assert.deepEqual(manual.map((p) => p.key), ['d', 'f', 'b', 'a'])
  // Trying to use an ordinary project as the anchor cannot lift a favorite above the default.
  const movedFavorite = ordering.moveId(saved, 'f', 'b', 'after')
  const still = ordering.orderProjects(projects, { mode: 'manual', favorites, activityOf: new Map(), savedIds: movedFavorite })
  assert.deepEqual(still.map((p) => p.key), ['d', 'f', 'a', 'b'])
})

test('session tiers keep pinned rows first, archived rows last and allow manual order inside a tier', () => {
  const rows = [
    session('a', 10),
    session('b', 50),
    session('p', 5),
    session('r', 99, { archived: true }),
    session('blank', 1000, { blank: true }),
  ]
  const options = { pinnedIds: ['p'], archivedIds: ['r'] }
  const recent = ordering.orderSessionRows(rows, { ...options, mode: 'recent' })
  assert.deepEqual(recent.map((r) => r.id), ['p', 'blank', 'b', 'a', 'r'])
  const manual = ordering.orderSessionRows(rows, {
    ...options,
    mode: 'manual',
    savedIds: ['b', 'a'],
  })
  assert.deepEqual(manual.map((r) => r.id), ['p', 'blank', 'b', 'a', 'r'])
  const moved = ordering.moveId(ordering.seedSessionOrder(manual), 'a', 'b', 'before')
  const manual2 = ordering.orderSessionRows(rows, { ...options, mode: 'manual', savedIds: moved })
  assert.deepEqual(manual2.map((r) => r.id), ['p', 'blank', 'a', 'b', 'r'])
})

test('new pinned, ordinary and archived members go to the top of their tier, but never cross it', () => {
  const rows = [
    session('old', 1),
    session('new', 999),
    session('p', 2),
    session('r', 3, { archived: true }),
  ]
  const ordered = ordering.orderSessionRows(rows, {
    mode: 'manual',
    pinnedIds: ['p'],
    archivedIds: ['r'],
    savedIds: ['old'],
  })
  assert.deepEqual(ordered.map((r) => r.id), ['p', 'new', 'old', 'r'])
  const moved = ordering.moveId(['p', 'old', 'r'], 'p', 'r', 'after')
  assert.deepEqual(moved, ['old', 'r', 'p'])
})

test('status maps plan-review and failed completions without treating them as generic done', () => {
  assert.equal(status.pendingKind('plan-review'), 'plan')
  assert.equal(status.pendingKind('question'), 'answer')
  assert.equal(status.pendingKind('approval'), 'approval')
  assert.deepEqual(status.rowStatus({ pendingInteraction: { kind: 'plan-review' } }), { tone: 'pending', kind: 'plan' })
  assert.deepEqual(status.rowStatus({ completionFailed: true, completionUnread: true }), { tone: 'failed' })
  const summary = status.summarizeProjectStatus(new Map([
    ['a', { pendingInteraction: { kind: 'approval' }, completionUnread: false, running: false }],
    ['b', { pendingInteraction: { kind: 'plan-review' }, completionUnread: false, running: false }],
    ['c', { completionFailed: true, completionUnread: true, running: false }],
    ['d', { completionUnread: true, running: false }],
    ['e', { running: true }],
  ]), ['a', 'b', 'c', 'd', 'e'])
  assert.deepEqual(summary.pending, { approval: 1, plan: 1, answer: 0, any: 2 })
  assert.equal(summary.failed, 1)
  assert.equal(summary.unread, 1)
  assert.equal(summary.running, 1)
  assert.equal(status.projectPendingLabelKey(summary), 'statusApproval')
})

test('storage loads legacy keys and quarantines unreadable JSON instead of silently overwriting it', () => {
  const store = new MemoryStorage()
  store.setItem(storage.STORAGE_KEYS.rules, '{broken')
  store.setItem(storage.STORAGE_KEYS.titles, JSON.stringify({ 'D:\\Demo': 'Demo name' }))
  store.setItem(storage.STORAGE_KEYS.order, JSON.stringify({
    version: 1,
    project: { mode: 'manual', ids: ['d:\\demo'] },
    sessions: { 'd:\\demo': { mode: 'manual', ids: ['s1'] } },
  }))
  const loaded = storage.loadPersisted(store)
  assert.deepEqual(loaded.data.rules, {})
  assert.deepEqual(loaded.data.titles, { 'd:\\demo': 'Demo name' })
  assert.equal(loaded.data.order.project.mode, 'manual')
  assert.equal(store.getItem(storage.STORAGE_KEYS.rules + ':recovery'), '{broken')
  assert.ok(loaded.issues.some((issue) => issue.code === 'storage.parse_failed'))
  assert.equal(loaded.blocked.length, 0)
})

test('storage refuses to overwrite a corrupt key when the recovery copy could not be saved', () => {
  const store = new MemoryStorage()
  const originalSet = store.setItem.bind(store)
  store.setItem = (key, value) => {
    if (key.endsWith(':recovery')) throw new Error('quota')
    originalSet(key, value)
  }
  store.setItem(storage.STORAGE_KEYS.favorites, 'not-json')
  const loaded = storage.loadPersisted(store)
  assert.deepEqual(loaded.data.favorites, [])
  assert.ok(loaded.blocked.includes(storage.STORAGE_KEYS.favorites))
  assert.ok(loaded.issues.some((issue) => issue.code === 'storage.recovery_failed'))
})

test('backup export/import round-trips and rejects invalid or oversized files', () => {
  const data = storage.defaultData()
  data.selectedId = 'd:\\demo'
  data.favorites = [{ key: 'd:\\demo', at: 5 }]
  data.rules = { 'd:\\demo\\code\\x': 'D:\\demo' }
  data.titles = { 'd:\\demo': 'Demo' }
  data.sessionRules = { s1: 'D:\\demo' }
  data.order.project = { mode: 'manual', ids: ['d:\\demo'] }
  data.order.sessions = { 'd:\\demo': { mode: 'manual', ids: ['s1'] } }
  const backup = storage.exportBackup(data, new Date('2026-12-28T00:00:00.000Z'))
  assert.equal(backup.schema, version.BACKUP_SCHEMA)
  const parsed = storage.parseBackupText(JSON.stringify(backup))
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.data, data)
  assert.deepEqual(parsed.counts, {
    favorites: 1, rules: 1, titles: 1, sessionRules: 1, projectOrder: 1, sessionOrders: 1,
  })
  assert.equal(storage.parseBackupText('{"schema":"wrong"}').ok, false)
  assert.equal(storage.parseBackupText('{').ok, false)
  assert.equal(storage.parseBackupText(' '.repeat(storage.MAX_BACKUP_CHARS + 1)).code, 'backup.too_large')
  const bad = JSON.parse(JSON.stringify(backup))
  bad.data.projectRules = { ['__proto__']: 'x' }
  assert.equal(storage.parseBackupText(JSON.stringify(bad)).ok, false)
  const badOrder = JSON.parse(JSON.stringify(backup))
  badOrder.data.order.version = 2
  assert.equal(storage.parseBackupText(JSON.stringify(badOrder)).ok, false)
})

test('backup applies to storage and reset removes plugin keys and recoveries only', () => {
  const store = new MemoryStorage()
  store.setItem('unrelated-key', 'keep')
  store.setItem(storage.STORAGE_KEYS.rules + ':recovery', 'old')
  const data = storage.defaultData()
  data.favorites = [{ key: 'd:\\a', at: 1 }]
  const result = storage.applyBackup(store, data)
  assert.equal(result.ok, true)
  assert.equal(JSON.parse(store.getItem(storage.STORAGE_KEYS.favorites))[0].key, 'd:\\a')
  const reset = storage.resetAll(store)
  assert.equal(reset.ok, true)
  assert.equal(store.getItem(storage.STORAGE_KEYS.favorites), null)
  assert.equal(store.getItem(storage.STORAGE_KEYS.rules + ':recovery'), null)
  assert.equal(store.getItem('unrelated-key'), 'keep')
})

test('diagnostics aggregates issue codes without storing raw values and redacts to counts', () => {
  let tick = 1000
  const store = diagnostics.createDiagnosticsStore({ now: () => ++tick, version: '9.9.9' })
  store.setLifecycle({ applyStarted: true, capabilities: { search: true } })
  store.record('action.rename_failed', 'warn')
  store.record('action.rename_failed', 'warn')
  store.record('slot.registered', 'info')
  store.setStorage({ available: true, counts: { favorites: 2 }, issues: 1 })
  const report = store.report()
  assert.equal(report.schema, version.DIAGNOSTICS_SCHEMA)
  assert.equal(report.plugin.version, '9.9.9')
  assert.equal(report.client.applyStarted, true)
  assert.equal(report.client.capabilities.search, true)
  assert.equal(report.storage.counts.favorites, 2)
  assert.deepEqual(report.issues.map((issue) => [issue.code, issue.count]), [['action.rename_failed', 2]])
  assert.equal(JSON.stringify(report).includes('D:\\'), false)
})

test('diagnostics setters ignore identical patches so renders do not loop', () => {
  const store = diagnostics.createDiagnosticsStore({ version: '9.9.9' })
  let emits = 0
  store.subscribe(() => { emits += 1 })
  store.setLifecycle({ mounted: true })
  assert.equal(emits, 1)
  store.setLifecycle({ mounted: true })
  assert.equal(emits, 1)
  store.setLifecycle({ capabilities: { search: true } })
  assert.equal(emits, 2)
  store.setLifecycle({ capabilities: { search: true } })
  assert.equal(emits, 2)
  store.setLifecycle({ capabilities: { search: false } })
  assert.equal(emits, 3)
  store.setInfo({ dshVersion: '0.4.0-rc.1' })
  store.setInfo({ dshVersion: '0.4.0-rc.1' })
  assert.equal(emits, 4)
  store.setStorage({ available: true, counts: { favorites: 2 }, issues: 0 })
  store.setStorage({ available: true, counts: { favorites: 2 }, issues: 0 })
  assert.equal(emits, 5)
  store.setStorage({ available: true, counts: { favorites: 3 }, issues: 0 })
  assert.equal(emits, 6)
})

test('drag geometry picks a stable insertion point by row midpoint and reports edge scrolling', () => {
  const rows = [
    { id: 'a', top: 0, bottom: 32 },
    { id: 'b', top: 32, bottom: 64 },
    { id: 'c', top: 64, bottom: 96 },
  ]
  assert.deepEqual(drag.resolveDropTarget(rows, 10), { id: 'a', half: 'before' })
  assert.deepEqual(drag.resolveDropTarget(rows, 20), { id: 'b', half: 'before' })
  assert.deepEqual(drag.resolveDropTarget(rows, 34), { id: 'b', half: 'before' })
  assert.deepEqual(drag.resolveDropTarget(rows, 50), { id: 'c', half: 'before' })
  assert.deepEqual(drag.resolveDropTarget(rows, 99), { id: 'c', half: 'after' })
  assert.equal(drag.resolveDropTarget([], 10), null)
  assert.equal(drag.edgeScrollStep(10, 0, 500, 200, 44, 16), -12)
  assert.equal(drag.edgeScrollStep(100, 0, 500, 200, 44, 16), 0)
  assert.equal(drag.edgeScrollStep(195, 0, 500, 200, 44, 16), 14)
  assert.equal(drag.edgeScrollStep(195, 0, 100, 200, 44, 16), 0)
})

test('search keeps title and content matches inside the current active project', () => {
  const rows = [
    session('a', 10, { title: 'Fix login', displayTitle: 'Fix login' }),
    session('b', 20, { title: 'Other', displayTitle: 'Other' }),
    session('archived', 30, { title: 'Fix old', displayTitle: 'Fix old' }),
  ]
  assert.deepEqual(search.titleMatches(rows, ' fix ').map((item) => item.row.id), ['archived', 'a'])
  const rowsById = Object.fromEntries(rows.map((row) => [row.id, row]))
  const result = search.hostMatches([
    { sessionId: 'a', field: 'title', title: 'Fix login' },
    { sessionId: 'b', field: 'content', snippet: 'login redirect' },
    { sessionId: 'archived', field: 'content', snippet: 'old login' },
    { sessionId: 'outside', field: 'content', snippet: 'login elsewhere' },
    { sessionId: 'b', field: 'content', snippet: 'duplicate' },
  ], {
    rowsById,
    projectIds: new Set(['a', 'b', 'archived']),
    archivedIds: new Set(['archived']),
    limit: 50,
  })
  assert.deepEqual(result.titles.map((item) => item.row.id), ['a'])
  assert.deepEqual(result.content.map((item) => [item.row.id, item.snippet]), [['b', 'login redirect']])
})

test('DSH version support check follows the published 0.4 minor line', () => {
  assert.equal(compat.isSupportedDshVersion('0.4.0-rc.1'), true)
  assert.equal(compat.isSupportedDshVersion('0.4.9'), true)
  assert.equal(compat.isSupportedDshVersion('0.5.0-rc.1'), false)
  assert.equal(compat.isSupportedDshVersion('nope'), null)
  assert.equal(version.DSH_RANGE, '^0.4.0-rc.1')
})

test('client dictionaries are complete in both languages', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(zh).sort())
  for (const [key, value] of Object.entries(en)) {
    assert.equal(typeof value, 'string', key)
    assert.notEqual(value.trim(), '', key)
  }
  for (const [key, value] of Object.entries(zh)) {
    assert.equal(typeof value, 'string', key)
    assert.notEqual(value.trim(), '', key)
  }
})
