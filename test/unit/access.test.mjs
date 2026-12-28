import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const { ACTIONS, collectPermissionSpecs, createAccessReader } = require(path.join(root, 'src', 'client', 'access.js'))

function fakeAccess(values = {}, options = {}) {
  const calls = []
  return {
    calls,
    service: {
      source(kind, id, action) {
        calls.push([kind, id, action])
        if (options.throwOn === `${kind}/${action}`) throw new Error('access unavailable')
        const key = `${kind}:${id}:${action}`
        return { getSnapshot: () => values[key] === true }
      },
    },
  }
}

test('access reader maps session, workspace, and global questions to the shared access state', () => {
  const { service, calls } = fakeAccess({
    [`session:s1:${ACTIONS.pinSession}`]: true,
    [`session:s1:${ACTIONS.renameSession}`]: false,
    [`workspace:w1:${ACTIONS.createSession}`]: true,
    [`global::${ACTIONS.openDesktopPath}`]: true,
  })
  const access = createAccessReader(service)
  assert.equal(access.available, true)
  assert.equal(access.session('s1', ACTIONS.pinSession), true)
  assert.equal(access.session('s1', ACTIONS.renameSession), false)
  assert.equal(access.session(null, ACTIONS.pinSession), false)
  assert.equal(access.workspace('w1', ACTIONS.createSession), true)
  assert.equal(access.workspace('w2', ACTIONS.createSession), false)
  assert.equal(access.global(ACTIONS.openDesktopPath), true)
  assert.equal(access.global(ACTIONS.searchSessions), false)
  assert.deepEqual(calls[0], ['session', 's1', ACTIONS.pinSession])
  assert.deepEqual(calls.at(-1), ['global', '', ACTIONS.searchSessions])
})

test('access reader fails open without the service, and fails closed on a broken source', () => {
  const missing = createAccessReader(undefined)
  assert.equal(missing.available, false)
  assert.equal(missing.session('s1', ACTIONS.pinSession), true)
  assert.equal(missing.workspace('w1', ACTIONS.deleteWorkspace), true)
  assert.equal(missing.global(ACTIONS.searchSessions), true)

  const { service } = fakeAccess({}, { throwOn: 'session/session/rename' })
  const broken = createAccessReader(service)
  assert.equal(broken.session('s1', ACTIONS.renameSession), false)
  assert.equal(broken.session('s1', ACTIONS.forkSession), false)
})

test('permission specs cover every project workspace, visible session, and global action once', () => {
  const projects = [
    {
      key: 'p1',
      primaryWorkspaceId: 'w1',
      members: [{ id: 'w1' }, { id: 'w2' }, { id: 'w2' }],
    },
    { key: 'p2', primaryWorkspaceId: null, members: [] },
    {
      key: 'p3',
      primaryWorkspaceId: 'w3',
      members: [{ id: 'w3' }, { id: null }],
    },
  ]
  const specs = collectPermissionSpecs({ projects, sessionIds: ['s1', 's2', 's1', ''] })
  const keys = new Set(specs.map((spec) => spec.join('\u0000')))
  assert.equal(keys.size, specs.length, 'no duplicate descriptors')
  for (const action of [
    ACTIONS.createSession,
    ACTIONS.renameWorkspace,
    ACTIONS.deleteWorkspace,
    ACTIONS.pinSession,
    ACTIONS.unpinSession,
    ACTIONS.archiveSession,
    ACTIONS.unarchiveSession,
    ACTIONS.renameSession,
    ACTIONS.forkSession,
    ACTIONS.openDesktopPath,
    ACTIONS.pickDirectory,
    ACTIONS.createWorkspace,
    ACTIONS.searchSessions,
  ]) {
    assert.ok([...keys].some((key) => key.endsWith('\u0000' + action)), action)
  }
  assert.ok(keys.has(`workspace\u0000w3\u0000${ACTIONS.deleteWorkspace}`))
  assert.ok(keys.has(`session\u0000s2\u0000${ACTIONS.forkSession}`))
  assert.ok(keys.has(`global\u0000\u0000${ACTIONS.searchSessions}`))
  assert.equal(keys.has(`workspace\u0000w3\u0000${ACTIONS.createSession}`), true)
})
