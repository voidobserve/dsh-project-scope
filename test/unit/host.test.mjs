// Host-side tests for the read-only diagnostics bridge and project_scope_doctor.
//
// Everything is in memory: fake Cordis context, tool registry, webServer, Node
// request streams, and response objects. No DSH process runs, no profile or
// repository file is modified, and stale/age checks use a controlled clock.

import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Readable } from 'node:stream'

import { apply } from '../../index.js'
import {
  BRIDGE_HEADER,
  BRIDGE_HEADER_VALUE,
  BRIDGE_PATH,
  MAX_SNAPSHOT_BYTES,
  getBridgeInfo,
} from '../../src/host/bridge.mjs'
import { STALE_AFTER_MS, buildDoctorReport, isSupportedDshVersion } from '../../src/host/doctor.mjs'
import { registerHost } from '../../src/host/index.mjs'
import { detectDshVersion, readPluginManifest } from '../../src/host/manifest.mjs'
import {
  MAX_ISSUES,
  MAX_RECENT,
  SNAPSHOT_SCHEMA,
  SnapshotError,
  sanitizeSnapshot,
} from '../../src/host/snapshot.mjs'
import { DOCTOR_TOOL_NAME, validateDoctorArgs } from '../../src/host/tool.mjs'

const packageManifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'))
const PLUGIN_VERSION = packageManifest.version
const ENGINES_DSH = packageManifest.engines?.dsh ?? null

const T0_TEXT = '2026-12-01T12:00:00.000Z'
const T0 = Date.parse(T0_TEXT)
const DSH_VERSION = '0.4.0-rc.1'

const BASE_COUNTS = Object.freeze({
  favorites: 1, rules: 2, titles: 3, sessionRules: 4, projectOrder: 5, sessionOrders: 6,
})
const ZERO_COUNTS = Object.freeze({
  favorites: 0, rules: 0, titles: 0, sessionRules: 0, projectOrder: 0, sessionOrders: 0,
})

function allCapabilities() {
  return {
    search: true, addProject: true, editProject: true, revealFolder: true,
    accessHooks: true, statusHook: true, portal: true,
  }
}

function zeroCapabilities() {
  return {
    search: false, addProject: false, editProject: false, revealFolder: false,
    accessHooks: false, statusHook: false, portal: false,
  }
}

// ------------------------------------------------------------------- fixtures

function makeSnapshot(overrides = {}) {
  const stamp = overrides.generatedAt ?? T0_TEXT
  const base = {
    schema: SNAPSHOT_SCHEMA,
    generatedAt: stamp,
    plugin: { version: PLUGIN_VERSION },
    dsh: { version: DSH_VERSION, enginesDsh: ENGINES_DSH },
    client: {
      applyStarted: true,
      slotRegistered: true,
      mounted: true,
      capabilities: allCapabilities(),
    },
    storage: { available: true, counts: { ...BASE_COUNTS }, issues: 0 },
    issues: [],
    recent: [{ t: stamp, level: 'info', code: 'slot.registered' }],
  }
  return {
    ...base,
    ...overrides,
    plugin: { ...base.plugin, ...(overrides.plugin ?? {}) },
    dsh: { ...base.dsh, ...(overrides.dsh ?? {}) },
    client: {
      ...base.client,
      ...(overrides.client ?? {}),
      capabilities: { ...base.client.capabilities, ...(overrides.client?.capabilities ?? {}) },
    },
    storage: {
      ...base.storage,
      ...(overrides.storage ?? {}),
      counts: { ...base.storage.counts, ...(overrides.storage?.counts ?? {}) },
    },
  }
}

// Malformed, oversized, and sensitive values mixed with valid data. Kept at
// module scope so the direct sanitizer test and the bridge test share one input.
const DIRTY_SNAPSHOT = {
  schema: SNAPSHOT_SCHEMA,
  generatedAt: T0_TEXT,
  secret: 'TOPSECRET',
  plugin: { version: '1.2.3', path: '/home/user/project' },
  dsh: { version: '0.4.0-rc.1', enginesDsh: '^0.4.0-rc.1', home: 'C:\\Users\\secret' },
  client: {
    applyStarted: true,
    slotRegistered: 'yes',
    mounted: true,
    projectName: 'Secret Project',
    capabilities: {
      search: true,
      addProject: 'true',
      editProject: false,
      revealFolder: 1,
      accessHooks: null,
      statusHook: true,
      portal: true,
      teleport: true,
    },
  },
  storage: {
    available: true,
    counts: {
      favorites: 1,
      rules: -2,
      titles: 3.9,
      sessionRules: '4',
      projectOrder: 1e99,
      sessionOrders: 6,
      extra: 9,
    },
    issues: 2,
    paths: ['C:\\secret'],
  },
  issues: [
    { code: 'action.rename_failed', level: 'WARN', count: 2.7, lastAt: T0_TEXT, projectName: 'Secret Project' },
    { code: 'bad code with spaces', level: 'error', count: 1 },
    { code: 'C:/Users/secret', level: 'error', count: 1 },
    'not-an-object',
    { code: 'storage.write_failed', level: 'error', count: 1, lastAt: 'not-a-date' },
  ],
  recent: [
    { t: T0_TEXT, level: 'info', code: 'slot.registered', title: 'Secret Session' },
    { t: 'not-a-date', level: 'debug', code: 'action.renamed' },
    { code: 'no-time', level: 'warn' },
    { t: T0_TEXT, level: 'error', code: 'bad code' },
  ],
  extra: { nested: 'TOPSECRET' },
}

function createClock(start = T0) {
  let current = start
  return {
    now: () => current,
    advance(ms) {
      current += ms
      return current
    },
  }
}

// ---------------------------------------------------------------------- fakes

function createFakeTools({ fail = false } = {}) {
  return {
    tools: [],
    register(tool) {
      if (fail) throw new Error('tool already registered')
      this.tools.push(tool)
      return () => {
        const index = this.tools.indexOf(tool)
        if (index !== -1) this.tools.splice(index, 1)
      }
    },
  }
}

function createFakeWebServer({ fail = false } = {}) {
  return {
    routes: [],
    register(route) {
      if (fail) throw new Error('duplicate route')
      this.routes.push(route)
      return () => {
        const index = this.routes.indexOf(route)
        if (index !== -1) this.routes.splice(index, 1)
      }
    },
  }
}

// Minimal stand-in for the Cordis context: get() reads services without an
// injection requirement, and inject() runs a child callback only when every
// dependency exists and collects the disposer the callback returns.
function createFakeContext({ services = {}, warnings = [] } = {}) {
  const cleanups = []
  const ctx = {
    services,
    injected: [],
    logger: { warn: (message) => warnings.push(message) },
    get(name) {
      return services[name]
    },
    inject(deps, callback) {
      ctx.injected.push(deps)
      if (!deps.every((dep) => services[dep] !== undefined)) return undefined
      const child = {
        get: ctx.get,
        logger: ctx.logger,
        webServer: services.webServer,
        tools: services.tools,
      }
      const cleanup = callback(child)
      if (typeof cleanup === 'function') cleanups.push(cleanup)
      return undefined
    },
    unload() {
      while (cleanups.length > 0) cleanups.pop()()
    },
  }
  return ctx
}

function setupHost(options = {}) {
  const {
    withTools = true,
    withWebServer = true,
    dshVersion = DSH_VERSION,
    now = () => T0,
    failTools = false,
    failWebServer = false,
  } = options
  const warnings = []
  const tools = withTools ? createFakeTools({ fail: failTools }) : null
  const webServer = withWebServer ? createFakeWebServer({ fail: failWebServer }) : null
  const services = {}
  if (tools !== null) services.tools = tools
  if (webServer !== null) services.webServer = webServer
  const ctx = createFakeContext({ services, warnings })
  const state = registerHost(ctx, { now, dshVersion })
  return {
    ctx,
    state,
    warnings,
    tools,
    webServer,
    route: webServer?.routes[0],
    tool: tools?.tools[0],
  }
}

// ------------------------------------------------------------------ transport

function createResponse() {
  return {
    status: 0,
    headers: {},
    body: '',
    headersSent: false,
    ended: false,
    writeHead(status, headers = {}) {
      this.status = status
      for (const [key, value] of Object.entries(headers)) this.headers[key.toLowerCase()] = value
      this.headersSent = true
      return this
    },
    end(body = '') {
      this.body += body
      this.ended = true
    },
  }
}

function createRequest({ method = 'GET', headers = {}, body, chunks } = {}) {
  const normalized = {}
  for (const [key, value] of Object.entries(headers)) normalized[key.toLowerCase()] = value
  const parts = chunks !== undefined ? chunks : body !== undefined ? [body] : []
  const req = Readable.from(parts.map((part) => Buffer.from(part)))
  req.method = method
  req.url = BRIDGE_PATH
  req.headers = normalized
  return req
}

async function invokeRoute(route, { method = 'GET', header = true, body, chunks, headers = {} } = {}) {
  const requestHeaders = { ...headers }
  if (header) requestHeaders[BRIDGE_HEADER] = BRIDGE_HEADER_VALUE
  const req = createRequest({ method, headers: requestHeaders, body, chunks })
  const res = createResponse()
  await route.handler(req, res)
  assert.equal(res.headers['content-type'], 'application/json; charset=utf-8')
  assert.equal(res.headers['cache-control'], 'no-store')
  return {
    status: res.status,
    headers: res.headers,
    text: res.body,
    json: res.body === '' ? null : JSON.parse(res.body),
  }
}

async function postSnapshot(host, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload)
  return invokeRoute(host.route, { method: 'POST', body })
}

async function readDoctorReport(tool, args = {}) {
  const text = await tool.execute(args)
  assert.equal(typeof text, 'string')
  return { text, report: JSON.parse(text) }
}

// ----------------------------------------------------------- definition checks

test('index.js apply registers route and tool, then cleans both up on unload', async () => {
  const warnings = []
  const tools = createFakeTools()
  const webServer = createFakeWebServer()
  const ctx = createFakeContext({
    services: { tools, webServer, profileContext: { runtimeVersion: DSH_VERSION } },
    warnings,
  })

  assert.equal(apply(ctx), undefined)
  assert.equal(ctx.injected.length, 2)
  assert.deepEqual(ctx.injected.map((deps) => [...deps]), [['webServer'], ['tools']])
  assert.equal(warnings.length, 0)

  const route = webServer.routes[0]
  const tool = tools.tools[0]
  assert.equal(route.kind, 'exact')
  assert.equal(route.path, BRIDGE_PATH)
  assert.equal(BRIDGE_PATH, '/api/plugins/dsh-project-scope/bridge')
  assert.equal(typeof route.handler, 'function')
  assert.equal(route.resource, undefined)
  // Omitted auth keeps the default authenticated admission; never anonymous.
  assert.equal(Object.hasOwn(route, 'auth'), false)
  assert.equal(tool.name, DOCTOR_TOOL_NAME)
  assert.equal(tool.name, 'project_scope_doctor')

  const info = await invokeRoute(route, { method: 'GET' })
  assert.equal(info.status, 200)
  assert.deepEqual(info.json, {
    pluginVersion: PLUGIN_VERSION,
    dshVersion: DSH_VERSION,
    enginesDsh: ENGINES_DSH,
    bridge: 'ready',
  })

  const nowText = new Date().toISOString()
  const posted = await postSnapshot({ route }, makeSnapshot({ generatedAt: nowText, recent: [] }))
  assert.equal(posted.status, 200)
  assert.equal(posted.json.ok, true)
  assert.match(posted.json.receivedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/)

  const { report } = await readDoctorReport(tool)
  assert.equal(report.status, 'ok')
  assert.equal(report.plugin.version, PLUGIN_VERSION)
  assert.equal(report.dsh.version, DSH_VERSION)
  assert.equal(report.dsh.enginesDsh, ENGINES_DSH)
  assert.equal(report.dsh.supported, true)
  assert.deepEqual(report.host, { tools: true, bridge: true })
  assert.equal(report.client.connected, true)
  assert.equal(report.client.mounted, true)
  assert.deepEqual(report.recent, [])

  ctx.unload()
  assert.equal(webServer.routes.length, 0)
  assert.equal(tools.tools.length, 0)
})

test('index.js apply tolerates a context without the optional services', () => {
  const ctx = createFakeContext({ services: {} })
  assert.equal(apply(ctx), undefined)
  assert.deepEqual(ctx.injected.map((deps) => [...deps]), [['webServer'], ['tools']])
})

test('project_scope_doctor satisfies the raw DSH tool contract', () => {
  const host = setupHost()
  const tool = host.tool

  assert.equal(tool.name, 'project_scope_doctor')
  assert.equal(typeof tool.description, 'string')
  assert.ok(tool.description.length > 100)
  assert.match(tool.description, /read-only/i)
  assert.match(tool.description, /never modifies/i)
  assert.match(tool.description, /export/i)
  assert.equal(typeof tool.execute, 'function')

  assert.equal(tool.parameters.type, 'object')
  assert.deepEqual(Object.keys(tool.parameters.properties), ['includeRecent'])
  assert.equal(tool.parameters.properties.includeRecent.type, 'boolean')
  assert.equal(tool.parameters.additionalProperties, false)
  assert.deepEqual(JSON.parse(JSON.stringify(tool.parameters)), tool.parameters)

  // Mirrors assertToolDefinition() in @deepseek-ai/dsh-tools 0.4.0-rc.1: output
  // must be an object with a supported schema and a render function, a declared
  // timeoutMs must be positive, and the reserved run_code name is rejected.
  assert.equal(tool.output !== null && typeof tool.output === 'object', true)
  assert.equal(typeof tool.output.render, 'function')
  assert.deepEqual(tool.output.schema, { type: 'string' })
  assert.ok(tool.timeoutMs === undefined || (Number.isFinite(tool.timeoutMs) && tool.timeoutMs > 0))
  assert.notEqual(tool.name, 'run_code')
  assert.equal(tool.host, 'independent')

  const rendered = tool.output.render({}, '{"status":"ok"}')
  assert.deepEqual(rendered, [{ type: 'text', text: '{"status":"ok"}' }])
})

// -------------------------------------------------------------------- bridge

test('bridge GET requires the custom header and returns Host facts', async () => {
  const host = setupHost({ now: () => T0 })
  assert.equal(BRIDGE_HEADER, 'x-dsh-project-scope')
  assert.equal(BRIDGE_HEADER_VALUE, '1')
  assert.equal(host.route.path, '/api/plugins/dsh-project-scope/bridge')

  const ok = await invokeRoute(host.route, { method: 'GET' })
  assert.equal(ok.status, 200)
  assert.deepEqual(ok.json, {
    pluginVersion: PLUGIN_VERSION,
    dshVersion: DSH_VERSION,
    enginesDsh: ENGINES_DSH,
    bridge: 'ready',
  })
  assert.deepEqual(getBridgeInfo(host.state), ok.json)

  for (const headers of [{}, { [BRIDGE_HEADER]: '0' }, { [BRIDGE_HEADER]: 'true' }]) {
    const response = await invokeRoute(host.route, { method: 'GET', header: false, headers })
    assert.equal(response.status, 403)
    assert.equal(response.json.error, 'forbidden')
  }
  const postWithoutHeader = await invokeRoute(host.route, {
    method: 'POST',
    header: false,
    body: JSON.stringify(makeSnapshot()),
  })
  assert.equal(postWithoutHeader.status, 403)
  assert.equal(host.state.latest, null)

  const undetected = setupHost({ dshVersion: null })
  const info = await invokeRoute(undetected.route, { method: 'GET' })
  assert.equal(info.json.dshVersion, null)
})

test('bridge rejects methods other than GET and POST with 405', async () => {
  const host = setupHost()
  for (const method of ['PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD']) {
    const response = await invokeRoute(host.route, { method })
    assert.equal(response.status, 405, method)
    assert.equal(response.headers.allow, 'GET, POST')
    assert.equal(response.json.error, 'method_not_allowed')
  }
  // The custom header is checked before the method.
  const withoutHeader = await invokeRoute(host.route, { method: 'PUT', header: false })
  assert.equal(withoutHeader.status, 403)
  assert.equal(host.state.latest, null)
})

test('bridge POST stores the snapshot and project_scope_doctor reports it', async () => {
  const host = setupHost({ now: () => T0 })
  const response = await postSnapshot(host, makeSnapshot())
  assert.equal(response.status, 200)
  assert.deepEqual(response.json, { ok: true, receivedAt: T0_TEXT })

  const { text, report } = await readDoctorReport(host.tool)
  assert.deepEqual(Object.keys(report), [
    'status', 'plugin', 'dsh', 'host', 'client', 'storage', 'issues', 'recent',
  ])
  assert.equal(report.status, 'ok')
  assert.deepEqual(report.plugin, { version: PLUGIN_VERSION })
  assert.deepEqual(report.dsh, { version: DSH_VERSION, enginesDsh: ENGINES_DSH, supported: true })
  assert.deepEqual(report.host, { tools: true, bridge: true })
  assert.deepEqual(report.client, {
    connected: true,
    mounted: true,
    ageMs: 0,
    stale: false,
    capabilities: allCapabilities(),
    slotRegistered: true,
    applyStarted: true,
  })
  assert.deepEqual(report.storage, {
    available: true,
    counts: { ...BASE_COUNTS },
    issues: 0,
  })
  assert.deepEqual(report.issues, [])
  assert.deepEqual(report.recent, [{ t: T0_TEXT, level: 'info', code: 'slot.registered' }])

  assert.equal(JSON.parse(text).status, 'ok')
  assert.deepEqual(host.tool.output.render({}, text), [{ type: 'text', text }])
})

test('bridge rejects malformed JSON and snapshots without replacing the last good one', async () => {
  const clock = createClock()
  const host = setupHost({ now: clock.now })
  const first = await postSnapshot(host, makeSnapshot())
  assert.equal(first.status, 200)
  const storedBefore = host.state.latest
  clock.advance(5_000)

  const sensitive = await postSnapshot(host, JSON.stringify({
    schema: 'dsh-project-scope/other@1',
    generatedAt: T0_TEXT,
    secret: 'TOPSECRET',
  }))
  assert.equal(sensitive.status, 400)
  assert.equal(sensitive.json.error, 'invalid_snapshot')
  assert.equal(sensitive.text.includes('TOPSECRET'), false)
  assert.equal(host.state.latest, storedBefore)

  const cases = [
    ['{', 'invalid_json', /valid JSON/],
    [JSON.stringify([]), 'invalid_snapshot', /must be a JSON object/],
    [JSON.stringify('text'), 'invalid_snapshot', /must be a JSON object/],
    [JSON.stringify(makeSnapshot({ schema: 'dsh-project-scope/other@1' })), 'invalid_snapshot', /schema must be/],
    [JSON.stringify(makeSnapshot({ generatedAt: 'yesterday' })), 'invalid_snapshot', /generatedAt must be/],
    [JSON.stringify({ schema: SNAPSHOT_SCHEMA }), 'invalid_snapshot', /generatedAt must be/],
    [JSON.stringify({ ...makeSnapshot(), issues: {} }), 'invalid_snapshot', /"issues" must be an array/],
    [JSON.stringify({ ...makeSnapshot(), recent: {} }), 'invalid_snapshot', /"recent" must be an array/],
    [JSON.stringify({ ...makeSnapshot(), plugin: [] }), 'invalid_snapshot', /"plugin" must be an object/],
    [JSON.stringify({ ...makeSnapshot(), storage: 'none' }), 'invalid_snapshot', /"storage" must be an object/],
    [JSON.stringify(makeSnapshot({ client: { note: 'x'.repeat(600) } })), 'invalid_snapshot', /strings must be at most 512/],
    [JSON.stringify(makeSnapshot({ recent: new Array(5000).fill('x') })), 'invalid_snapshot', /at most 4096 values/],
  ]
  for (const [body, code, message] of cases) {
    const response = await postSnapshot(host, body)
    assert.equal(response.status, 400, body.slice(0, 80))
    assert.equal(response.json.error, code)
    assert.match(response.json.message, message)
    assert.equal(response.text.includes('TOPSECRET'), false)
    assert.equal(host.state.latest, storedBefore)
  }

  // The page may send an empty body, which is invalid JSON rather than a
  // partial update.
  const empty = await invokeRoute(host.route, { method: 'POST', body: '' })
  assert.equal(empty.status, 400)
  assert.equal(empty.json.error, 'invalid_json')

  const { report } = await readDoctorReport(host.tool)
  assert.equal(report.status, 'ok')
  assert.equal(report.client.ageMs, 5_000)
})

test('bridge accepts a minimal valid envelope and defaults missing sections safely', async () => {
  const host = setupHost({ now: () => T0 })
  const response = await postSnapshot(host, { schema: SNAPSHOT_SCHEMA, generatedAt: T0_TEXT })
  assert.equal(response.status, 200)

  const { report } = await readDoctorReport(host.tool)
  assert.equal(report.status, 'degraded')
  assert.equal(report.client.connected, true)
  assert.equal(report.client.mounted, false)
  assert.deepEqual(report.client.capabilities, zeroCapabilities())
  assert.deepEqual(report.storage, { available: false, counts: { ...ZERO_COUNTS }, issues: 0 })
  assert.deepEqual(report.issues, [])
  assert.deepEqual(report.recent, [])
})

test('bridge enforces the 64 KiB body limit with 413', async () => {
  const host = setupHost({ now: () => T0 })
  const base = JSON.stringify(makeSnapshot())
  assert.ok(Buffer.byteLength(base) < MAX_SNAPSHOT_BYTES)
  const exact = base + ' '.repeat(MAX_SNAPSHOT_BYTES - Buffer.byteLength(base))
  assert.equal(Buffer.byteLength(exact), MAX_SNAPSHOT_BYTES)

  const accepted = await postSnapshot(host, exact)
  assert.equal(accepted.status, 200)

  const tooLong = await postSnapshot(host, exact + ' ')
  assert.equal(tooLong.status, 413)
  assert.equal(tooLong.json.error, 'payload_too_large')
  assert.equal(tooLong.headers.connection, 'close')

  const declared = await invokeRoute(host.route, {
    method: 'POST',
    headers: { 'content-length': String(MAX_SNAPSHOT_BYTES + 1) },
    body: '{}',
  })
  assert.equal(declared.status, 413)
  assert.equal(declared.json.error, 'payload_too_large')
  assert.equal(declared.headers.connection, 'close')

  const { report } = await readDoctorReport(host.tool)
  assert.equal(report.client.connected, true)
  assert.equal(report.client.ageMs, 0)
})

// ------------------------------------------------------------------ snapshot

test('sanitizeSnapshot keeps only whitelisted fields and bounds values', () => {
  const cleaned = sanitizeSnapshot(DIRTY_SNAPSHOT)
  assert.deepEqual(cleaned, {
    schema: SNAPSHOT_SCHEMA,
    generatedAt: T0_TEXT,
    plugin: { version: '1.2.3' },
    dsh: { version: '0.4.0-rc.1', enginesDsh: '^0.4.0-rc.1' },
    client: {
      applyStarted: true,
      slotRegistered: false,
      mounted: true,
      capabilities: {
        search: true,
        addProject: false,
        editProject: false,
        revealFolder: false,
        accessHooks: false,
        statusHook: true,
        portal: true,
      },
    },
    storage: {
      available: true,
      counts: {
        favorites: 1,
        rules: 0,
        titles: 3,
        sessionRules: 0,
        projectOrder: 1_000_000,
        sessionOrders: 6,
      },
      issues: 2,
    },
    issues: [
      { code: 'action.rename_failed', level: 'warn', count: 2, lastAt: T0_TEXT },
      { code: 'storage.write_failed', level: 'error', count: 1 },
    ],
    recent: [
      { t: T0_TEXT, level: 'info', code: 'slot.registered' },
      { level: 'info', code: 'action.renamed' },
      { level: 'warn', code: 'no-time' },
    ],
  })

  const text = JSON.stringify(cleaned)
  for (const forbidden of ['TOPSECRET', 'Secret Project', 'Secret Session', '/home/user', 'projectName', 'teleport', 'C:', 'extra']) {
    assert.equal(text.includes(forbidden), false, forbidden)
  }

  assert.throws(() => sanitizeSnapshot([]), SnapshotError)
  assert.throws(() => sanitizeSnapshot(null), SnapshotError)
  assert.throws(() => sanitizeSnapshot('snapshot'), SnapshotError)
  assert.throws(() => sanitizeSnapshot({ ...makeSnapshot(), schema: 'wrong' }), /schema must be/)
  assert.throws(() => sanitizeSnapshot(makeSnapshot({ generatedAt: 'not-a-date' })), /generatedAt must be/)
})

test('snapshot arrays keep at most 20 issues and 30 recent entries', async () => {
  const issues = Array.from({ length: 25 }, (_, index) => ({
    code: `issue.code_${index}`, level: 'warn', count: 1, lastAt: T0_TEXT,
  }))
  const recent = Array.from({ length: 35 }, (_, index) => ({
    t: T0_TEXT, level: 'info', code: `event.code_${index}`,
  }))

  const cleaned = sanitizeSnapshot(makeSnapshot({ issues, recent }))
  assert.equal(MAX_ISSUES, 20)
  assert.equal(MAX_RECENT, 30)
  assert.equal(cleaned.issues.length, MAX_ISSUES)
  assert.equal(cleaned.issues[0].code, 'issue.code_0')
  assert.equal(cleaned.issues[19].code, 'issue.code_19')
  assert.equal(cleaned.recent.length, MAX_RECENT)
  assert.equal(cleaned.recent[0].code, 'event.code_0')
  assert.equal(cleaned.recent[29].code, 'event.code_29')

  const host = setupHost({ now: () => T0 })
  const posted = await postSnapshot(host, makeSnapshot({ issues, recent }))
  assert.equal(posted.status, 200)
  const { report } = await readDoctorReport(host.tool)
  assert.equal(report.issues.length, 20)
  assert.equal(report.recent.length, 30)
  assert.equal(report.status, 'degraded')
})

test('a dirty snapshot reaches the tool only after whitelist cleaning', async () => {
  const host = setupHost({ now: () => T0 })
  const posted = await postSnapshot(host, DIRTY_SNAPSHOT)
  assert.equal(posted.status, 200)

  const { text, report } = await readDoctorReport(host.tool)
  assert.equal(report.status, 'degraded')
  assert.equal(report.client.connected, true)
  assert.equal(report.client.slotRegistered, false)
  assert.deepEqual(report.client.capabilities, {
    search: true,
    addProject: false,
    editProject: false,
    revealFolder: false,
    accessHooks: false,
    statusHook: true,
    portal: true,
  })
  assert.deepEqual(report.storage.counts, {
    favorites: 1,
    rules: 0,
    titles: 3,
    sessionRules: 0,
    projectOrder: 1_000_000,
    sessionOrders: 6,
  })
  assert.equal(report.storage.issues, 2)
  assert.deepEqual(report.issues, [
    { code: 'action.rename_failed', level: 'warn', count: 2, lastAt: T0_TEXT },
    { code: 'storage.write_failed', level: 'error', count: 1 },
  ])
  assert.deepEqual(report.recent, [
    { t: T0_TEXT, level: 'info', code: 'slot.registered' },
    { level: 'info', code: 'action.renamed' },
    { level: 'warn', code: 'no-time' },
  ])
  for (const forbidden of ['TOPSECRET', 'Secret Project', 'Secret Session', '/home/user', 'projectName', 'teleport', 'C:', 'home']) {
    assert.equal(text.includes(forbidden), false, forbidden)
  }
})

test('only the latest accepted snapshot is kept in memory', async () => {
  const clock = createClock()
  const host = setupHost({ now: clock.now })
  await postSnapshot(host, makeSnapshot({
    storage: { counts: { favorites: 1 } },
    recent: [{ t: T0_TEXT, level: 'info', code: 'first.event' }],
  }))
  clock.advance(2_000)
  const secondTime = new Date(clock.now()).toISOString()
  const posted = await postSnapshot(host, makeSnapshot({
    generatedAt: secondTime,
    storage: { counts: { favorites: 7 } },
    recent: [{ t: secondTime, level: 'warn', code: 'second.event' }],
  }))
  assert.equal(posted.status, 200)
  assert.deepEqual(posted.json, { ok: true, receivedAt: secondTime })

  const { report } = await readDoctorReport(host.tool)
  assert.equal(report.storage.counts.favorites, 7)
  assert.equal(report.client.ageMs, 0)
  assert.deepEqual(report.recent, [{ t: secondTime, level: 'warn', code: 'second.event' }])
})

// -------------------------------------------------------------------- doctor

test('project_scope_doctor reports not_connected and never invents client state', async () => {
  const host = setupHost({ now: () => T0 })
  const { report } = await readDoctorReport(host.tool)

  assert.equal(report.status, 'not_connected')
  assert.deepEqual(report.plugin, { version: PLUGIN_VERSION })
  assert.deepEqual(report.dsh, { version: DSH_VERSION, enginesDsh: ENGINES_DSH, supported: true })
  assert.deepEqual(report.host, { tools: true, bridge: true })
  assert.deepEqual(report.client, {
    connected: false,
    mounted: false,
    ageMs: null,
    stale: false,
    capabilities: zeroCapabilities(),
    slotRegistered: false,
    applyStarted: false,
  })
  assert.deepEqual(report.storage, {
    available: false,
    counts: { ...ZERO_COUNTS },
    issues: 0,
  })
  assert.deepEqual(report.issues, [])
  assert.deepEqual(report.recent, [])
})

test('stale snapshots are retained but reported as not_connected', async () => {
  const clock = createClock()
  const host = setupHost({ now: clock.now })
  const postedAt = new Date(clock.now()).toISOString()
  await postSnapshot(host, makeSnapshot({ generatedAt: postedAt }))

  let { report } = await readDoctorReport(host.tool)
  assert.equal(report.status, 'ok')
  assert.equal(report.client.ageMs, 0)
  assert.equal(report.client.stale, false)

  clock.advance(STALE_AFTER_MS)
  ;({ report } = await readDoctorReport(host.tool))
  assert.equal(report.status, 'ok')
  assert.equal(report.client.connected, true)
  assert.equal(report.client.ageMs, STALE_AFTER_MS)
  assert.equal(report.client.stale, false)

  clock.advance(1)
  ;({ report } = await readDoctorReport(host.tool))
  assert.equal(report.status, 'not_connected')
  assert.equal(report.client.connected, false)
  assert.equal(report.client.stale, true)
  assert.equal(report.client.ageMs, STALE_AFTER_MS + 1)
  // The last snapshot's data is still visible for inspection.
  assert.equal(report.client.mounted, true)
  assert.equal(report.client.applyStarted, true)
  assert.equal(report.client.slotRegistered, true)
  assert.deepEqual(report.client.capabilities, allCapabilities())
  assert.equal(report.storage.available, true)
  assert.equal(report.storage.counts.favorites, 1)
  assert.deepEqual(report.recent, [{ t: postedAt, level: 'info', code: 'slot.registered' }])
})

test('fresh snapshots with problems report degraded', async () => {
  const clock = createClock()
  const host = setupHost({ now: clock.now })

  let posted = await postSnapshot(host, makeSnapshot({ client: { mounted: false } }))
  assert.equal(posted.status, 200)
  let { report } = await readDoctorReport(host.tool)
  assert.equal(report.status, 'degraded')
  assert.equal(report.client.connected, true)
  assert.equal(report.client.mounted, false)

  posted = await postSnapshot(host, makeSnapshot({
    issues: [{ code: 'action.rename_failed', level: 'warn', count: 1, lastAt: T0_TEXT }],
  }))
  assert.equal(posted.status, 200)
  ;({ report } = await readDoctorReport(host.tool))
  assert.equal(report.status, 'degraded')
  assert.equal(report.issues.length, 1)
  assert.equal(report.issues[0].code, 'action.rename_failed')

  posted = await postSnapshot(host, makeSnapshot({ storage: { issues: 3 } }))
  assert.equal(posted.status, 200)
  ;({ report } = await readDoctorReport(host.tool))
  assert.equal(report.status, 'degraded')
  assert.equal(report.storage.issues, 3)
  assert.equal(report.issues.length, 0)
})

test('an incompatible or unknown DSH version is classified without hiding client data', async () => {
  const incompatible = setupHost({ dshVersion: '0.5.0', now: () => T0 })
  let posted = await postSnapshot(incompatible, makeSnapshot())
  assert.equal(posted.status, 200)
  let { report } = await readDoctorReport(incompatible.tool)
  assert.equal(report.status, 'incompatible')
  assert.deepEqual(report.dsh, { version: '0.5.0', enginesDsh: ENGINES_DSH, supported: false })
  assert.equal(report.client.connected, true)
  assert.equal(report.client.mounted, true)

  // Incompatible wins over not_connected when no snapshot exists.
  const offline = setupHost({ dshVersion: '0.5.0', now: () => T0 })
  ;({ report } = await readDoctorReport(offline.tool))
  assert.equal(report.status, 'incompatible')
  assert.equal(report.client.connected, false)

  // An undetectable version is unknown, not unsupported.
  const unknown = setupHost({ dshVersion: null, now: () => T0 })
  posted = await postSnapshot(unknown, makeSnapshot())
  assert.equal(posted.status, 200)
  ;({ report } = await readDoctorReport(unknown.tool))
  assert.equal(report.dsh.version, null)
  assert.equal(report.dsh.supported, null)
  assert.equal(report.status, 'ok')

  const unparseable = setupHost({ dshVersion: 'dev-build', now: () => T0 })
  posted = await postSnapshot(unparseable, makeSnapshot())
  assert.equal(posted.status, 200)
  ;({ report } = await readDoctorReport(unparseable.tool))
  assert.equal(report.dsh.version, 'dev-build')
  assert.equal(report.dsh.supported, null)
  assert.equal(report.status, 'ok')
})

test('DSH support is the 0.4.x minor line; unparseable versions are unknown', () => {
  assert.equal(isSupportedDshVersion('0.4.0-rc.1'), true)
  assert.equal(isSupportedDshVersion('0.4.0'), true)
  assert.equal(isSupportedDshVersion('0.4.99'), true)
  assert.equal(isSupportedDshVersion('0.5.0'), false)
  assert.equal(isSupportedDshVersion('0.3.9'), false)
  assert.equal(isSupportedDshVersion('1.4.0'), false)
  assert.equal(isSupportedDshVersion(null), null)
  assert.equal(isSupportedDshVersion(undefined), null)
  assert.equal(isSupportedDshVersion(''), null)
  assert.equal(isSupportedDshVersion('0.4'), null)
  assert.equal(isSupportedDshVersion('dev-build'), null)

  // Direct report assembly: a stale snapshot stays visible as stale/not_connected.
  const report = buildDoctorReport({
    plugin: { version: '9.9.9', enginesDsh: '^0.4.0-rc.1' },
    dshVersion: '0.4.0-rc.1',
    host: { tools: true, bridge: false },
    latest: {
      receivedAt: T0_TEXT,
      snapshot: sanitizeSnapshot(makeSnapshot()),
    },
    now: T0 + STALE_AFTER_MS + 1,
    includeRecent: false,
  })
  assert.equal(report.status, 'not_connected')
  assert.equal(report.plugin.version, '9.9.9')
  assert.equal(report.host.bridge, false)
  assert.equal(report.client.stale, true)
  assert.equal(report.client.ageMs, STALE_AFTER_MS + 1)
  assert.equal(Object.hasOwn(report, 'recent'), false)
})

test('project_scope_doctor validates arguments and honors includeRecent', async () => {
  const host = setupHost({ now: () => T0 })
  await postSnapshot(host, makeSnapshot())
  const tool = host.tool

  for (const args of [null, undefined, [], 'includeRecent=true', 42]) {
    await assert.rejects(tool.execute(args), /invalid arguments: expected an object/)
  }
  await assert.rejects(tool.execute({ extra: true }), /unknown field "extra"; supported fields: includeRecent/)
  await assert.rejects(tool.execute({ includeRecent: 'yes' }), /"includeRecent" must be a boolean/)
  await assert.rejects(tool.execute({ includeRecent: 1 }), /"includeRecent" must be a boolean/)
  await assert.rejects(tool.execute({ includeRecent: null }), /"includeRecent" must be a boolean/)

  assert.throws(() => validateDoctorArgs([]), /expected an object/)
  assert.deepEqual(validateDoctorArgs({}), { includeRecent: true })
  assert.deepEqual(validateDoctorArgs({ includeRecent: false }), { includeRecent: false })

  const omitted = await readDoctorReport(tool, { includeRecent: false })
  assert.equal(Object.hasOwn(omitted.report, 'recent'), false)
  assert.deepEqual(Object.keys(omitted.report), [
    'status', 'plugin', 'dsh', 'host', 'client', 'storage', 'issues',
  ])
  assert.equal(omitted.text.includes('slot.registered'), false)

  const included = await readDoctorReport(tool, {})
  assert.deepEqual(included.report.recent, [{ t: T0_TEXT, level: 'info', code: 'slot.registered' }])

  const explicit = await readDoctorReport(tool, { includeRecent: true })
  assert.deepEqual(explicit.report.recent, included.report.recent)
})

// ---------------------------------------------------------------- lifecycle

test('both Host children are optional and cleanup releases their registrations', async () => {
  const full = setupHost()
  assert.equal(full.warnings.length, 0)
  assert.equal(full.webServer.routes.length, 1)
  assert.equal(full.tools.tools.length, 1)
  full.ctx.unload()
  assert.equal(full.webServer.routes.length, 0)
  assert.equal(full.tools.tools.length, 0)
  assert.deepEqual(full.state.host, { tools: false, bridge: false })

  const bridgeOnly = setupHost({ withTools: false })
  assert.equal(bridgeOnly.warnings.length, 0)
  assert.equal(bridgeOnly.tools, null)
  assert.equal(bridgeOnly.webServer.routes.length, 1)
  const info = await invokeRoute(bridgeOnly.route, { method: 'GET' })
  assert.equal(info.status, 200)
  assert.deepEqual(bridgeOnly.state.host, { tools: false, bridge: true })
  bridgeOnly.ctx.unload()
  assert.equal(bridgeOnly.webServer.routes.length, 0)

  const toolOnly = setupHost({ withWebServer: false })
  assert.equal(toolOnly.warnings.length, 0)
  assert.equal(toolOnly.tools.tools.length, 1)
  const { report } = await readDoctorReport(toolOnly.tool)
  assert.deepEqual(report.host, { tools: true, bridge: false })
  assert.equal(report.status, 'not_connected')
  toolOnly.ctx.unload()
  assert.equal(toolOnly.tools.tools.length, 0)

  const bare = setupHost({ withTools: false, withWebServer: false })
  assert.equal(bare.warnings.length, 0)
  assert.deepEqual(bare.state.host, { tools: false, bridge: false })
})

test('registration failures are warned about and leave the other child working', async () => {
  const noBridge = setupHost({ failWebServer: true })
  assert.equal(noBridge.webServer.routes.length, 0)
  assert.equal(noBridge.tools.tools.length, 1)
  assert.equal(noBridge.warnings.length, 1)
  assert.match(noBridge.warnings[0], /could not register the diagnostics bridge/)
  assert.deepEqual(noBridge.state.host, { tools: true, bridge: false })
  const { report } = await readDoctorReport(noBridge.tool)
  assert.deepEqual(report.host, { tools: true, bridge: false })
  noBridge.ctx.unload()

  const noTool = setupHost({ failTools: true })
  assert.equal(noTool.webServer.routes.length, 1)
  assert.equal(noTool.tools.tools.length, 0)
  assert.equal(noTool.warnings.length, 1)
  assert.match(noTool.warnings[0], /could not register project_scope_doctor/)
  assert.deepEqual(noTool.state.host, { tools: false, bridge: true })
  const info = await invokeRoute(noTool.route, { method: 'GET' })
  assert.equal(info.status, 200)
  noTool.ctx.unload()
  assert.equal(noTool.webServer.routes.length, 0)
})

test('manifest facts and DSH version detection use runtime services first', () => {
  const manifest = readPluginManifest()
  assert.equal(manifest.version, PLUGIN_VERSION)
  assert.equal(manifest.enginesDsh, ENGINES_DSH)

  assert.equal(detectDshVersion({
    get: (name) => (name === 'profileContext' ? { runtimeVersion: '0.4.0-rc.1' } : undefined),
  }), '0.4.0-rc.1')
  assert.equal(detectDshVersion({
    get: (name) => (name === 'pluginManager' ? { runtimeVersion: '0.4.7' } : undefined),
  }), '0.4.7')
  assert.equal(detectDshVersion(
    { get: () => undefined },
    { readInstalled: () => '0.4.2' },
  ), '0.4.2')
  assert.equal(detectDshVersion(
    { get: () => undefined },
    { readInstalled: () => null },
  ), null)
  assert.equal(detectDshVersion(
    { get: () => { throw new Error('not injected') } },
    { readInstalled: () => null },
  ), null)
  // A blank service value falls through rather than reporting an empty version.
  assert.equal(detectDshVersion(
    { get: () => ({ runtimeVersion: '   ' }) },
    { readInstalled: () => '0.4.3' },
  ), '0.4.3')
})
