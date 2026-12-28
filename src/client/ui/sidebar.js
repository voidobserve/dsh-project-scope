'use strict'

const React = require('react')
const h = React.createElement

const { normalizePath, resolveRoot } = require('../../core/paths.js')
const {
  workspaceRows,
  groupProjects,
  isArchived,
  lastActivity,
} = require('../../core/grouping.js')
const {
  orderProjects,
  seedProjectOrder,
  projectTier,
  orderSessionRows,
  seedSessionOrder,
  sessionTier,
  moveId,
  promoteId,
} = require('../../core/ordering.js')
const {
  rowStatus,
  statusOfMap,
  summarizeProjectStatus,
} = require('../../core/status.js')
const { relativeTime, titleOf } = require('../../core/format.js')
const { titleMatches, hostMatches } = require('../../core/search.js')
const {
  defaultOrder,
  storageCounts,
  exportBackup,
  parseBackupText,
  applyBackup,
  resetAll,
  MAX_BACKUP_CHARS,
} = require('../../core/storage.js')
const { isSupportedDshVersion } = require('../../core/compat.js')
const { VERSION } = require('../../core/version.js')
const { createPersistence } = require('../persistence.js')
const { resolveDesktopFiles, clientCapabilities, safeGet } = require('../capabilities.js')
const { ACTIONS, collectPermissionSpecs, createAccessReader } = require('../access.js')
const { fetchHostInfo, hasRpc, pushDiagnostics } = require('../bridge.js')
const { createDragController } = require('../drag.js')
const { copyText, downloadJson, stamp } = require('../files.js')
const { DocumentPortalLayer } = require('./portal.js')
const icons = require('./icons.js')
const { renderHeader, renderProjectMenu, renderProjectListMenu } = require('./header.js')
const { renderSessionToolbar, renderSessionArea, renderRowMenu } = require('./sessions.js')
const { renderAssignment } = require('./assignment.js')
const { renderDiagnostics } = require('./diagnostics.js')
const styles = require('../styles.css')

const EMPTY_SEARCH = Object.freeze({ loading: false, error: false, title: [], content: [] })

function useStore(store) {
  const [, bump] = React.useReducer((value) => value + 1, 0)
  React.useEffect(() => {
    if (!store || typeof store.subscribe !== 'function') return undefined
    return store.subscribe(bump)
  }, [store])
  if (!store || typeof store.getSnapshot !== 'function') return undefined
  return store.getSnapshot()
}

// Subscribe to every access source the current view can ask about. The shared
// sources are identity-stable, so one listener lets permission changes
// (including viewer grants/revocations) re-render without remounting rows.
function useAccessSubscription(remoteAccess, specs) {
  const [, bump] = React.useReducer((value) => value + 1, 0)
  const key = specs.map((spec) => spec.join('\u0000')).join('\u0001')
  React.useEffect(() => {
    if (!remoteAccess || typeof remoteAccess.source !== 'function' || specs.length === 0) return undefined
    const seen = new Set()
    const unsubscribes = []
    for (const [kind, id, action] of specs) {
      const sourceKey = kind + '\u0000' + id + '\u0000' + action
      if (seen.has(sourceKey)) continue
      seen.add(sourceKey)
      try {
        const source = remoteAccess.source(kind, id, action)
        if (source && typeof source.subscribe === 'function') {
          const unsubscribe = source.subscribe(bump)
          if (typeof unsubscribe === 'function') unsubscribes.push(unsubscribe)
        }
      } catch {
        // An unavailable source keeps the fail-open display; the Host still decides.
      }
    }
    return () => {
      for (const unsubscribe of unsubscribes) {
        try {
          unsubscribe()
        } catch {
          // A torn-down source must not break the sidebar effect cleanup.
        }
      }
    }
  }, [remoteAccess, key])
}

function safeLocalStorage() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : undefined
  } catch {
    return undefined
  }
}

function interpolate(template, params) {
  let text = String(template)
  for (const key of Object.keys(params || {})) {
    text = text.split('{' + key + '}').join(String(params[key]))
  }
  return text
}

function ProjectScope(props) {
  try {
    return renderScope(props)
  } catch (error) {
    try {
      if (props && props.diagnostics) props.diagnostics.record('render.failed', 'error')
    } catch {
      // Diagnostics must never mask the actual render error.
    }
    const detail = String((error && (error.stack || error.message)) || error)
    return h('div', {
      style: {
        padding: '12px 10px',
        font: '12px/1.5 ui-monospace, SFMono-Regular, Consolas, monospace',
        color: '#ff9b9b',
        whiteSpace: 'pre-wrap',
        wordBreak: 'break-word',
      },
    }, 'project-scope render error:\n' + detail)
  }
}

function renderScope(props) {
  const t = props.t
  const diagnostics = props.diagnostics
  const ctx = props.ctx
  const wide = props.wide !== false
  const portalAvailable = typeof props.useDocumentPortal === 'function'

  const persistenceRef = React.useRef(null)
  if (persistenceRef.current === null) persistenceRef.current = createPersistence(safeLocalStorage())
  const persistence = persistenceRef.current
  const initial = persistence.initial

  const [selectedId, setSelectedId] = React.useState(initial.selectedId)
  const [menuOpen, setMenuOpen] = React.useState(false)
  const [filter, setFilter] = React.useState('')
  const [rowMenu, setRowMenu] = React.useState(null)
  const [showArchived, setShowArchived] = React.useState(false)
  const [favorites, setFavorites] = React.useState(initial.favorites)
  const [now, setNow] = React.useState(() => Date.now())
  const [renamingId, setRenamingId] = React.useState(null)
  const [renameDraft, setRenameDraft] = React.useState('')
  const [rules, setRules] = React.useState(initial.rules)
  const [titles, setTitles] = React.useState(initial.titles)
  const [sessionRules, setSessionRules] = React.useState(initial.sessionRules)
  const [order, setOrder] = React.useState(initial.order)
  const [editing, setEditing] = React.useState(null)
  const [projectMenu, setProjectMenu] = React.useState(false)
  const [renamingHeader, setRenamingHeader] = React.useState(false)
  const [canReveal, setCanReveal] = React.useState(false)
  const [renamingProject, setRenamingProject] = React.useState(null)
  const [projectDraft, setProjectDraft] = React.useState('')
  const [menuPos, setMenuPos] = React.useState(null)
  const [projectMenuPos, setProjectMenuPos] = React.useState(null)
  const [searchQuery, setSearchQuery] = React.useState('')
  const [searchData, setSearchData] = React.useState(EMPTY_SEARCH)
  const [notice, setNotice] = React.useState(null)
  const [drag, setDrag] = React.useState(null)

  const rootRef = React.useRef(null)
  const overlayRef = React.useRef(null)
  const fileInputRef = React.useRef(null)
  const cancelEdit = React.useRef(false)
  const renameGuard = React.useRef(false)
  const headerRenameGuard = React.useRef(false)
  const projectRenameGuard = React.useRef(false)
  const noticeSeq = React.useRef(0)
  const orderRef = React.useRef(order)
  orderRef.current = order
  const lastProjectRef = React.useRef(null)
  const dragCommitRef = React.useRef(null)
  const dragCtlRef = React.useRef(null)
  const bridgeRef = React.useRef({ info: 'idle', push: 'idle', dshVersion: null })
  const servicesRef = React.useRef(null)
  const reportedRef = React.useRef({ capabilities: null, storage: null })
  if (dragCtlRef.current === null) {
    dragCtlRef.current = createDragController({
      onState: (next) => setDrag(next),
      onCommit: (move) => {
        if (dragCommitRef.current) dragCommitRef.current(move)
      },
    })
  }

  // Cordis returns a fresh tracing Proxy for tracked services on every ctx.get().
  // Keep the first set for the component lifetime so hook dependency arrays stay
  // stable; otherwise memoized capability/storage patches fire on every render
  // and keep resetting the bridge push timer.
  if (servicesRef.current === null) {
    const sessions = safeGet(ctx, 'sessions')
    const workspaces = safeGet(ctx, 'workspaces')
    servicesRef.current = {
      sessions,
      workspaces,
      uiWorkspace: safeGet(ctx, 'uiWorkspace'),
      connection: safeGet(ctx, 'connection'),
      remoteAccess: safeGet(ctx, 'remoteAccess'),
      sessionsList: sessions && sessions.list,
      workspacesList: workspaces && workspaces.list,
      environments: workspaces && workspaces.environments,
    }
  }
  const stableServices = servicesRef.current
  const sessionsService = stableServices.sessions
  const workspacesService = stableServices.workspaces
  const uiWorkspace = stableServices.uiWorkspace
  const connection = stableServices.connection
  const remoteAccess = stableServices.remoteAccess
  const access = createAccessReader(remoteAccess)
  const desktopFiles = React.useMemo(() => resolveDesktopFiles(ctx), [ctx])
  const sessionsSnapshot = useStore(stableServices.sessionsList)
  const workspacesSnapshot = useStore(stableServices.workspacesList)
  const environments = useStore(stableServices.environments)
  const diagState = useStore(diagnostics)
  const statusMap = typeof props.useSessionStatus === 'function' ? props.useSessionStatus((value) => value) : null
  const contextMenu = typeof props.useContextMenu === 'function' ? props.useContextMenu() : null
  const sectionScroller = typeof props.useSectionScroller === 'function' ? props.useSectionScroller() : null
  const bindScrollerRef = sectionScroller && sectionScroller.bindScrollerRef

  const t0 = typeof t === 'function' ? t : (key) => key
  const workspaces = workspaceRows(workspacesSnapshot, environments)
  const sessionIds = sessionsSnapshot && Array.isArray(sessionsSnapshot.ids)
    ? sessionsSnapshot.ids
    : (sessionsSnapshot && sessionsSnapshot.byId ? Object.keys(sessionsSnapshot.byId) : [])
  const byId = (sessionsSnapshot && sessionsSnapshot.byId) || {}
  const projects = React.useMemo(() => groupProjects({
    workspaces,
    sessionIds,
    rules,
    sessionRules,
    titles,
  }), [workspacesSnapshot, environments, rules, sessionRules, titles])

  const favoriteSet = React.useMemo(() => new Set(favorites.map((entry) => entry.key)), [favorites])
  const projectMode = order.project && order.project.mode === 'manual' ? 'manual' : 'recent'
  const activityOf = React.useMemo(() => {
    const map = new Map()
    for (const project of projects) {
      let latest = 0
      for (const id of project.sessionIds) {
        const row = byId[id]
        if (!row) continue
        const stamp = lastActivity(row)
        if (stamp > latest) latest = stamp
      }
      map.set(project.key, latest)
    }
    return map
  }, [projects, sessionsSnapshot])

  const orderedProjects = React.useMemo(() => orderProjects(projects, {
    mode: projectMode,
    favorites,
    activityOf,
    savedIds: order.project && Array.isArray(order.project.ids) ? order.project.ids : [],
  }), [projects, projectMode, favorites, activityOf, order.project])

  const currentSessionId = React.useMemo(() => {
    for (const row of Object.values(byId)) {
      const retained = row && row.retainedBy && row.retainedBy.mainView
      if (retained && retained > 0) return row.id
    }
    return null
  }, [sessionsSnapshot])

  const resolvedKey = React.useMemo(() => {
    const containing = currentSessionId
      ? projects.find((project) => project.sessionIds.indexOf(currentSessionId) !== -1)
      : undefined
    if (containing) return containing.key
    if (selectedId !== null && selectedId !== undefined) {
      const remembered = projects.find((project) => project.key === selectedId)
      if (remembered) return remembered.key
    }
    return orderedProjects.length > 0 ? orderedProjects[0].key : null
  }, [selectedId, projects, orderedProjects, currentSessionId])
  const selected = projects.find((project) => project.key === resolvedKey) || null

  const pinnedIds = workspacesSnapshot && Array.isArray(workspacesSnapshot.pinnedSessionIds)
    ? workspacesSnapshot.pinnedSessionIds
    : []
  const archivedIds = workspacesSnapshot && Array.isArray(workspacesSnapshot.archivedSessionIds)
    ? workspacesSnapshot.archivedSessionIds
    : []
  const pinnedSet = React.useMemo(() => new Set(pinnedIds), [workspacesSnapshot])
  const archivedSet = React.useMemo(() => new Set(archivedIds), [workspacesSnapshot])
  const sessionEntry = selected ? order.sessions[selected.key] : undefined
  const sessionSortMode = sessionEntry && sessionEntry.mode === 'manual' ? 'manual' : 'recent'

  const allProjectRows = React.useMemo(() => {
    if (!selected) return []
    const seen = new Set()
    const rows = []
    for (const id of selected.sessionIds) {
      if (seen.has(id)) continue
      seen.add(id)
      const row = byId[id]
      if (row) rows.push(row)
    }
    return rows
  }, [selected, sessionsSnapshot])

  const orderedAllRows = React.useMemo(() => orderSessionRows(allProjectRows, {
    mode: sessionSortMode,
    savedIds: sessionEntry && Array.isArray(sessionEntry.ids) ? sessionEntry.ids : [],
    pinnedIds,
    archivedIds,
  }), [allProjectRows, sessionSortMode, sessionEntry, workspacesSnapshot])
  const rows = React.useMemo(() => orderedAllRows.filter((row) => showArchived || !archivedSet.has(row.id)), [orderedAllRows, showArchived, workspacesSnapshot])
  const accessSessionIds = allProjectRows.map((row) => row.id)
  if (rowMenu && accessSessionIds.indexOf(rowMenu.id) === -1) accessSessionIds.push(rowMenu.id)
  const accessSpecs = collectPermissionSpecs({ projects, sessionIds: accessSessionIds })
  useAccessSubscription(remoteAccess, accessSpecs)

  const projectTitle = (project) => {
    if (!project) return t0('switcherLabel')
    if (project.isUngrouped) return t0('switcherUngrouped')
    return project.title || t0('switcherUntitled')
  }
  const sessionTitle = (row) => titleOf(row, t0('untitled'))
  const projectTierOf = (project) => projectTier(project, favoriteSet)
  const sessionTierOf = (row) => sessionTier(row, pinnedSet, archivedSet)
  const filteredProjects = orderedProjects.filter((project) => {
    const needle = filter.trim().toLowerCase()
    if (needle === '') return true
    return projectTitle(project).toLowerCase().indexOf(needle) !== -1
      || String(project.path || '').toLowerCase().indexOf(needle) !== -1
  })

  const capabilities = React.useMemo(() => clientCapabilities({
    services: { sessions: sessionsService, workspaces: workspacesService, uiWorkspace, remoteAccess },
    props,
    desktopFiles,
  }), [sessionsService, workspacesService, uiWorkspace, remoteAccess, props.ctx, desktopFiles])
  const hasSearch = capabilities.search
  const hasAddProject = capabilities.addProject
  const hasEditProject = capabilities.editProject
  const canRenameSession = typeof (sessionsService && sessionsService.using) === 'function'
  const hasRemoveProject = typeof (workspacesService && workspacesService.delete) === 'function'
  const canAddProject = hasAddProject
    && access.global(ACTIONS.pickDirectory)
    && access.global(ACTIONS.createWorkspace)
  const canRevealFolder = canReveal && access.global(ACTIONS.openDesktopPath)
  const canSearchHost = hasSearch && access.global(ACTIONS.searchSessions)
  // A project can aggregate several Workspaces and has no primary when its
  // members sit below the grouped root (for example a code/project-* tree).
  // Resolve a concrete member so "new session" and "edit workspace" work there
  // too: current session's Workspace first, then primary, most recent, first.
  const projectWorkspaceId = (project) => {
    if (!project || project.isUngrouped) return null
    const memberIds = Array.isArray(project.workspaceIds) ? project.workspaceIds : []
    if (memberIds.length === 0) return null
    const rows = workspaces.filter((workspace) => memberIds.indexOf(workspace.id) !== -1)
    if (rows.length === 0) return null
    if (currentSessionId) {
      const active = rows.find((workspace) => workspace.sessionIds.indexOf(currentSessionId) !== -1)
      if (active) return active.id
    }
    if (project.primaryWorkspaceId) return project.primaryWorkspaceId
    let bestId = rows[0].id
    let latest = Number.NEGATIVE_INFINITY
    for (const workspace of rows) {
      for (const id of workspace.sessionIds) {
        const row = byId[id]
        if (!row) continue
        const stamp = lastActivity(row) || 0
        if (stamp > latest) {
          latest = stamp
          bestId = workspace.id
        }
      }
    }
    return bestId
  }
  const canCreateInProject = (project) => {
    const workspaceId = projectWorkspaceId(project)
    return Boolean(workspaceId && access.workspace(workspaceId, ACTIONS.createSession))
  }
  const canEditWorkspace = (workspaceId) => Boolean(
    hasEditProject && workspaceId && access.workspace(workspaceId, ACTIONS.renameWorkspace),
  )
  const canRemoveProject = (project) => Boolean(
    project && !project.isUngrouped && hasRemoveProject
    && (project.members.length === 0
      || project.members.every((member) => access.workspace(member.id, ACTIONS.deleteWorkspace))),
  )
  const canPinRow = (row) => Boolean(
    row && access.session(row.id, pinnedSet.has(row.id) ? ACTIONS.unpinSession : ACTIONS.pinSession),
  )
  const canArchiveRow = (row) => Boolean(
    row && access.session(row.id, archivedSet.has(row.id) ? ACTIONS.unarchiveSession : ACTIONS.archiveSession),
  )
  const canRenameRow = (row) => Boolean(
    row && canRenameSession && access.session(row.id, ACTIONS.renameSession),
  )
  const canForkRow = (row) => Boolean(row && access.session(row.id, ACTIONS.forkSession))
  const canNewSession = canCreateInProject(selected)
  const mergeTargets = orderedProjects.filter((project) => !project.isUngrouped && (!selected || project.key !== selected.key))
  const hasCustomTitle = (project) => Boolean(project && Object.prototype.hasOwnProperty.call(titles, project.key))
  const visibleCount = (project) => (project ? project.sessionIds.reduce((total, id) => total + (byId[id] && !archivedSet.has(id) ? 1 : 0), 0) : 0)
  const projectActivity = (project) => activityOf.get(project.key) || 0
  const relativeTimeFor = (source) => {
    const value = typeof source === 'number' ? source : lastActivity(source)
    return relativeTime(value, now)
  }
  const projectStatus = (project) => summarizeProjectStatus(statusMap, project.sessionIds)
  const rowStatusInfo = (row) => {
    const raw = statusOfMap(statusMap, row.id)
    const mapped = rowStatus(raw)
    if (mapped.tone === 'pending') {
      const labelKey = mapped.kind === 'approval' ? 'statusApproval' : mapped.kind === 'plan' ? 'statusPlan' : 'statusAnswer'
      return { tone: 'pending', label: t0(labelKey) }
    }
    if (mapped.tone === 'failed') return { tone: 'failed', label: t0('statusFailed') }
    if (mapped.tone === 'running') return { tone: 'running', label: t0('statusRunning') }
    if (mapped.tone === 'done') return { tone: 'done', label: t0('statusDone') }
    return { tone: 'idle', label: '' }
  }

  const searchActive = searchQuery.trim() !== ''
  const currentData = {
    selectedId: resolvedKey !== null && resolvedKey !== undefined ? resolvedKey : selectedId,
    favorites,
    rules,
    titles,
    sessionRules,
    order,
  }
  const counts = React.useMemo(() => storageCounts({
    favorites,
    rules,
    titles,
    sessionRules,
    order,
  }), [favorites, rules, titles, sessionRules, order])

  function collectData() {
    return {
      selectedId: resolvedKey !== null && resolvedKey !== undefined ? resolvedKey : selectedId,
      favorites,
      rules,
      titles,
      sessionRules,
      order,
    }
  }

  function makeReport() {
    const report = diagnostics.report()
    report.storage = {
      available: persistence.available,
      counts: counts,
      issues: persistence.issueCount(),
    }
    return report
  }

  const reportSnapshot = makeReport()
  const dshVersion = reportSnapshot.dsh.version
  const dshUnsupported = dshVersion ? isSupportedDshVersion(dshVersion) === false : false
  const diag = {
    report: reportSnapshot,
    counts,
    storageIssues: persistence.issueCount(),
    events: diagState ? diagState.events : [],
    healthy: persistence.available && persistence.issueCount() === 0
      && reportSnapshot.issues.length === 0 && !dshUnsupported,
  }
  const diagCtx = { diag }

  const search = {
    active: searchActive,
    query: searchQuery,
    loading: searchData.loading,
    error: searchData.error,
    supported: hasSearch,
    hostAllowed: canSearchHost,
    titleMatches: searchData.title,
    contentMatches: searchData.content,
  }

  const canUseConfirm = () => {
    try {
      return typeof window !== 'undefined' && typeof window.confirm === 'function'
    } catch {
      return false
    }
  }
  function confirmDialog(message) {
    return canUseConfirm() ? Boolean(window.confirm(message)) : false
  }

  function notify(message, tone = 'info', action = null) {
    const id = noticeSeq.current + 1
    noticeSeq.current = id
    setNotice({ id, message, tone, action })
  }

  function reportSaveFailure(result) {
    diagnostics.record('storage.write_failed', 'warn')
    notify(t0('saveFailed'), 'error')
    return result
  }

  function persistField(kind, value) {
    const result = persistence.save(kind, value)
    if (!result.ok) reportSaveFailure(result)
    return result
  }

  function persistOrder(next) {
    const result = persistence.save('order', next)
    if (!result.ok) {
      reportSaveFailure(result)
      return false
    }
    return true
  }

  function setEditingSafe(next) {
    setEditing(next)
    if (next !== null) {
      setMenuOpen(false)
      setProjectMenu(false)
      setRowMenu(null)
    }
  }

  function openSessionSafe(id) {
    try {
      uiWorkspace.openSession(id)
    } catch (error) {
      diagnostics.record('action.open_failed', 'warn')
      notify(t0('openFailed'), 'error')
    }
  }

  function openWorkspaceSafe(workspaceId) {
    if (!workspaceId || !access.workspace(workspaceId, ACTIONS.createSession)) {
      diagnostics.record('action.open_workspace_failed', 'warn')
      notify(t0('openFailed'), 'error')
      return
    }
    try {
      Promise.resolve(uiWorkspace.openWorkspace(workspaceId)).catch(() => {
        diagnostics.record('action.open_workspace_failed', 'warn')
        notify(t0('openFailed'), 'error')
      })
    } catch (error) {
      diagnostics.record('action.open_workspace_failed', 'warn')
      notify(t0('openFailed'), 'error')
    }
  }

  function closeMenus() {
    setMenuOpen(false)
    setProjectMenu(false)
    setRowMenu(null)
  }

  // Right-click (and the ContextMenu key/Shift+F10) opens DSH's shared session
  // menu. Our own dropdowns are closed first so the two menus cannot overlap;
  // getTriggerProps also keeps our Enter/Alt+Arrow row handler intact.
  function sessionTriggerProps(row, handlers) {
    const base = Object.assign({}, handlers || {})
    if (typeof base.onContextMenu !== 'function') base.onContextMenu = () => closeMenus()
    if (!row || row.blank === true || !contextMenu || typeof contextMenu.getTriggerProps !== 'function') return base
    try {
      return contextMenu.getTriggerProps(
        { kind: 'session', value: { sessionId: row.id, displayTitle: sessionTitle(row) } },
        base,
      )
    } catch {
      return base
    }
  }

  function rootRect() {
    try {
      if (rootRef.current && typeof rootRef.current.getBoundingClientRect === 'function') {
        return rootRef.current.getBoundingClientRect()
      }
    } catch {
      // fall through to a safe box
    }
    return { left: 0, top: 0, width: 248, right: 248, bottom: 32 }
  }

  function viewportHeight() {
    try {
      if (typeof window !== 'undefined' && Number.isFinite(window.innerHeight) && window.innerHeight > 0) return window.innerHeight
    } catch {
      // ignore
    }
    return 768
  }

  function computeDropdownPosition(event) {
    const box = rootRect()
    let anchor = { bottom: box.top + 32 }
    try {
      if (event && event.currentTarget && typeof event.currentTarget.getBoundingClientRect === 'function') {
        anchor = event.currentTarget.getBoundingClientRect()
      }
    } catch {
      // keep the fallback anchor
    }
    const height = viewportHeight()
    const top = Math.round(anchor.bottom + 4)
    const width = Math.max(180, Math.round(box.width + 12))
    const maxHeight = Math.max(180, Math.min(Math.round(height * 0.6), height - top - 8))
    return {
      left: Math.round(box.left - 6),
      top,
      width,
      maxHeight,
    }
  }

  function toggleProjectList(event) {
    if (menuOpen) {
      setMenuOpen(false)
      return
    }
    setProjectMenu(false)
    setRowMenu(null)
    setMenuPos(computeDropdownPosition(event))
    setMenuOpen(true)
  }

  function closeProjectList() {
    setMenuOpen(false)
  }

  function toggleProjectMenu(event) {
    if (!selected || selected.isUngrouped) return
    if (projectMenu) {
      setProjectMenu(false)
      return
    }
    setMenuOpen(false)
    setRowMenu(null)
    setProjectMenuPos(computeDropdownPosition(event))
    setProjectMenu(true)
  }

  function closeProjectMenu() {
    setProjectMenu(false)
  }

  function switchTo(project) {
    if (!project) return
    if (dragCtlRef.current && dragCtlRef.current.shouldIgnoreClick && dragCtlRef.current.shouldIgnoreClick()) return
    setMenuOpen(false)
    setFilter('')
    setRowMenu(null)
    setSearchQuery('')
    setSearchData(EMPTY_SEARCH)
    setSelectedId(project.key)
    const candidates = project.sessionIds
      .map((id) => byId[id])
      .filter(Boolean)
      .filter((row) => !archivedSet.has(row.id))
    const openable = candidates.filter((row) => !row.blank)
    const target = (openable.length > 0 ? openable : candidates)
      .slice()
      .sort((a, b) => lastActivity(b) - lastActivity(a))[0]
    if (target) {
      openSessionSafe(target.id)
      return
    }
    const workspaceId = projectWorkspaceId(project)
    if (workspaceId && canCreateInProject(project)) openWorkspaceSafe(workspaceId)
  }

  function newSession() {
    const workspaceId = projectWorkspaceId(selected)
    if (!selected || !workspaceId || !canCreateInProject(selected)) return
    closeMenus()
    try {
      if (typeof uiWorkspace.startSession === 'function') {
        uiWorkspace.startSession(workspaceId)
      } else {
        openWorkspaceSafe(workspaceId)
      }
    } catch {
      openWorkspaceSafe(workspaceId)
    }
    diagnostics.record('action.new_session', 'info')
  }

  async function addProject() {
    closeMenus()
    if (!canAddProject) {
      notify(t0('addProjectUnsupported'), 'error')
      return
    }
    try {
      const picked = await uiWorkspace.pickDirectory()
      if (picked === null || picked === undefined || picked === '') return
      const created = await workspacesService.create({ path: picked })
      if (!created || !created.workspaceId) throw new Error('workspace create returned no id')
      const key = resolveRoot(created.path || picked, rules).toLowerCase()
      setSelectedId(key)
      setEditing(null)
      if (typeof uiWorkspace.startSession === 'function') uiWorkspace.startSession(created.workspaceId)
      else await uiWorkspace.openWorkspace(created.workspaceId)
      diagnostics.record('action.add_project', 'info')
      notify(t0('projectAdded'), 'success')
    } catch (error) {
      diagnostics.record('action.add_project_failed', 'warn')
      notify(t0('addProjectFailed'), 'error')
    }
  }

  function editWorkspace(workspaceId) {
    if (!canEditWorkspace(workspaceId)) {
      diagnostics.record('action.edit_project_failed', 'warn')
      notify(t0('editProjectFailed'), 'error')
      return
    }
    try {
      uiWorkspace.editProject(workspaceId)
    } catch {
      diagnostics.record('action.edit_project_failed', 'warn')
      notify(t0('editProjectFailed'), 'error')
    }
  }

  function editSelectedWorkspace() {
    setProjectMenu(false)
    const workspaceId = projectWorkspaceId(selected)
    if (!workspaceId) return
    editWorkspace(workspaceId)
  }

  async function revealPath(path) {
    if (!canRevealFolder || !desktopFiles || typeof desktopFiles.open !== 'function' || !path) {
      diagnostics.record('action.reveal_failed', 'warn')
      notify(t0('openFolderFailed'), 'error')
      return
    }
    try {
      const revealed = await desktopFiles.open({ path, action: 'reveal' })
      if (revealed && revealed.ok) return
      const opened = await desktopFiles.open({ path })
      if (opened && opened.ok) return
      throw new Error('folder open refused')
    } catch {
      diagnostics.record('action.reveal_failed', 'warn')
      notify(t0('openFolderFailed'), 'error')
    }
  }

  function revealSelected() {
    setProjectMenu(false)
    if (selected && selected.path) void revealPath(selected.path)
  }

  function selectHeaderText(project) {
    if (!project || project.isUngrouped) return
    cancelEdit.current = false
    headerRenameGuard.current = false
    setProjectDraft(project.title || '')
    setRenamingHeader(true)
  }

  function startHeaderRename(event) {
    if (!selected || selected.isUngrouped) return
    setMenuOpen(false)
    setProjectMenu(false)
    setRowMenu(null)
    selectHeaderText(selected)
  }

  function commitHeaderRename() {
    if (headerRenameGuard.current) return
    if (!selected || selected.isUngrouped) {
      setRenamingHeader(false)
      return
    }
    headerRenameGuard.current = true
    const name = String(projectDraft || '').trim()
    setRenamingHeader(false)
    if (name === '') return
    const next = { ...titles, [selected.key]: name }
    setTitles(next)
    persistField('titles', next)
  }

  function cancelHeaderRename() {
    cancelEdit.current = true
    headerRenameGuard.current = true
    setRenamingHeader(false)
  }

  function onHeaderRenameBlur() {
    if (cancelEdit.current) {
      cancelEdit.current = false
      return
    }
    commitHeaderRename()
  }

  function startProjectRename(project) {
    if (!project || project.isUngrouped) return
    cancelEdit.current = false
    projectRenameGuard.current = false
    setProjectDraft(project.title || '')
    setRenamingProject(project.key)
  }

  function commitProjectRename(project) {
    if (projectRenameGuard.current) return
    projectRenameGuard.current = true
    const name = String(projectDraft || '').trim()
    setRenamingProject(null)
    if (!project || project.isUngrouped || name === '') return
    const next = { ...titles, [project.key]: name }
    setTitles(next)
    persistField('titles', next)
  }

  function cancelProjectRename() {
    cancelEdit.current = true
    projectRenameGuard.current = true
    setRenamingProject(null)
  }

  function onProjectRenameBlur(project) {
    if (cancelEdit.current) {
      cancelEdit.current = false
      return
    }
    commitProjectRename(project)
  }

  function onProjectRenameKeyDown(event, project) {
    if (event.key === 'Enter') {
      event.preventDefault()
      commitProjectRename(project)
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelProjectRename()
    }
  }

  function resetProjectTitle(project) {
    if (!project) return
    const next = { ...titles }
    delete next[project.key]
    setTitles(next)
    persistField('titles', next)
    setRenamingProject(null)
    setProjectMenu(false)
  }

  function toggleFavorite(project) {
    if (!project || project.isUngrouped || projectTierOf(project) === 'default') return
    const existing = favorites.find((entry) => entry.key === project.key)
    let nextFavorites
    if (existing) nextFavorites = favorites.filter((entry) => entry.key !== project.key)
    else nextFavorites = favorites.concat({ key: project.key, at: Date.now() })
    setFavorites(nextFavorites)
    persistField('favorites', nextFavorites)
    if (!existing && projectMode === 'manual') {
      const base = seedProjectOrder(orderedProjects)
      const ids = promoteId(base, project.key)
      const next = { ...orderRef.current, project: { mode: 'manual', ids } }
      if (persistOrder(next)) setOrder(next)
    }
  }

  function openAssignment() {
    closeMenus()
    setEditingSafe({ mode: 'browse' })
  }

  function openMergeSelected() {
    setProjectMenu(false)
    if (!selected || selected.isUngrouped) return
    setEditingSafe({ mode: 'merge', from: selected.key })
  }

  function openDiagnostics() {
    closeMenus()
    setEditingSafe({ mode: 'diagnostics' })
  }

  function closeEditor() {
    setEditing(null)
  }

  function mergeProjectInto(project, target) {
    if (!project || !target || project.isUngrouped || target.isUngrouped || project.key === target.key) return
    const next = { ...rules }
    next[project.key] = target.path
    for (const member of project.members) next[normalizePath(member.path).toLowerCase()] = target.path
    setRules(next)
    persistField('rules', next)
    setSelectedId(target.key)
    setEditing({ mode: 'browse' })
    setRowMenu(null)
  }

  function detachMember(member) {
    if (!member) return
    const path = normalizePath(member.path)
    const next = { ...rules }
    next[path.toLowerCase()] = path
    setRules(next)
    persistField('rules', next)
  }

  function resetScope() {
    if (!confirmDialog(t0('scopeResetConfirm'))) return
    setRules({})
    persistField('rules', {})
    setEditing({ mode: 'browse' })
  }

  function assignSession(sessionId, project) {
    if (!sessionId || !project || project.isUngrouped) return
    const next = { ...sessionRules, [sessionId]: project.path }
    setSessionRules(next)
    persistField('sessionRules', next)
    setEditing(null)
    setSelectedId(project.key)
    setRowMenu(null)
  }

  function clearSessionAssign(sessionId) {
    if (!sessionId || sessionRules[sessionId] === undefined) return
    const next = { ...sessionRules }
    delete next[sessionId]
    setSessionRules(next)
    persistField('sessionRules', next)
    const host = workspaces.find((workspace) => workspace.sessionIds.indexOf(sessionId) !== -1)
    if (host) setSelectedId(resolveRoot(host.path, rules).toLowerCase())
    setEditing(null)
    setRowMenu(null)
  }

  async function removeProject(project) {
    if (!project || project.isUngrouped) return
    if (!canRemoveProject(project)) {
      diagnostics.record('action.remove_failed', 'warn')
      notify(t0('removeFailed'), 'error')
      return
    }
    const label = project.title || project.path || t0('scopeTitle')
    if (!confirmDialog(label + '\n\n' + t0('scopeRemoveConfirm'))) return
    try {
      for (const member of project.members) await workspacesService.delete(member.id)
    } catch (error) {
      diagnostics.record('action.remove_failed', 'warn')
      notify(t0('removeFailed'), 'error')
      return
    }
    const nextRules = { ...rules }
    for (const member of project.members) delete nextRules[normalizePath(member.path).toLowerCase()]
    delete nextRules[project.key]
    const nextTitles = { ...titles }
    delete nextTitles[project.key]
    const nextSessionRules = { ...sessionRules }
    for (const sessionId of Object.keys(nextSessionRules)) {
      if (normalizePath(nextSessionRules[sessionId]).toLowerCase() === project.key) delete nextSessionRules[sessionId]
    }
    const nextFavorites = favorites.filter((entry) => entry.key !== project.key)
    const nextOrder = {
      ...orderRef.current,
      project: {
        ...orderRef.current.project,
        ids: orderRef.current.project.ids.filter((id) => id !== project.key),
      },
      sessions: { ...orderRef.current.sessions },
    }
    delete nextOrder.sessions[project.key]
    setRules(nextRules)
    persistField('rules', nextRules)
    setTitles(nextTitles)
    persistField('titles', nextTitles)
    setSessionRules(nextSessionRules)
    persistField('sessionRules', nextSessionRules)
    setFavorites(nextFavorites)
    persistField('favorites', nextFavorites)
    setOrder(nextOrder)
    persistField('order', nextOrder)
    if (resolvedKey === project.key) setSelectedId('')
    setEditing(null)
    setProjectMenu(false)
    setRowMenu(null)
    diagnostics.record('action.remove_project', 'info')
    notify(t0('removeProjectDone'), 'success')
  }

  function looksActive(error) {
    const text = String((error && (error.code || error.message)) || error || '')
    return text.indexOf('session-active') !== -1
  }

  async function archiveSession(row) {
    setRowMenu(null)
    if (!canArchiveRow(row)) {
      diagnostics.record('action.archive_failed', 'warn')
      notify(t0('archiveFailed'), 'error')
      return
    }
    try {
      await uiWorkspace.archiveSession(row.id)
    } catch (error) {
      if (!looksActive(error)) {
        diagnostics.record('action.archive_failed', 'warn')
        notify(t0('archiveFailed'), 'error')
        return
      }
      if (!confirmDialog(t0('archiveActiveConfirm'))) return
      try {
        await uiWorkspace.archiveSession(row.id, { stopActivity: true })
      } catch (retryError) {
        diagnostics.record('action.archive_failed', 'warn')
        notify(t0('archiveFailed'), 'error')
      }
    }
  }

  async function unarchiveRow(row) {
    setRowMenu(null)
    if (!canArchiveRow(row)) {
      diagnostics.record('action.unarchive_failed', 'warn')
      notify(t0('unarchiveFailed'), 'error')
      return
    }
    try {
      await uiWorkspace.unarchiveSession(row.id)
    } catch {
      diagnostics.record('action.unarchive_failed', 'warn')
      notify(t0('unarchiveFailed'), 'error')
    }
  }

  async function forkSession(row) {
    setRowMenu(null)
    if (!canForkRow(row)) {
      diagnostics.record('action.fork_failed', 'warn')
      notify(t0('forkFailed'), 'error')
      return
    }
    try {
      const childId = await uiWorkspace.forkSession(row.id)
      if (childId) openSessionSafe(childId)
    } catch {
      diagnostics.record('action.fork_failed', 'warn')
      notify(t0('forkFailed'), 'error')
    }
  }

  async function copySessionId(row) {
    setRowMenu(null)
    const copied = await copyText(row.id)
    if (copied) notify(t0('copied'), 'success')
    else {
      diagnostics.record('action.copy_failed', 'warn')
      notify(t0('copyFailed'), 'error')
    }
  }

  async function togglePin(row) {
    const pinned = pinnedSet.has(row.id)
    if (!canPinRow(row)) {
      diagnostics.record('action.pin_failed', 'warn')
      notify(t0('pinFailed'), 'error')
      return
    }
    try {
      if (pinned) await uiWorkspace.unpinSession(row.id)
      else await uiWorkspace.pinSession(row.id)
    } catch {
      diagnostics.record('action.pin_failed', 'warn')
      notify(t0('pinFailed'), 'error')
      return
    }
    if (!pinned && sessionSortMode === 'manual' && selected) {
      const base = seedSessionOrder(orderedAllRows)
      const ids = promoteId(base, row.id)
      const next = {
        ...orderRef.current,
        sessions: { ...orderRef.current.sessions, [selected.key]: { mode: 'manual', ids } },
      }
      if (persistOrder(next)) setOrder(next)
    }
  }

  function startRowRename(row) {
    if (!row || archivedSet.has(row.id) || !canRenameRow(row)) return
    setRowMenu(null)
    cancelEdit.current = false
    renameGuard.current = false
    setRenamingId(row.id)
    setRenameDraft(titleOf(row, ''))
  }

  function onRenameChange(event) {
    setRenameDraft(event.target.value)
  }

  async function commitRename() {
    if (renameGuard.current) return
    const id = renamingId
    const title = String(renameDraft || '').trim()
    if (!id || title === '') {
      setRenamingId(null)
      return
    }
    renameGuard.current = true
    setRenamingId(null)
    try {
      if (!canRenameRow(byId[id])) throw new Error('rename unavailable')
      const result = await sessionsService.using(id, { source: 'controllerOperation' }, (reference) => reference.binding.session.rename(title))
      if (result && result.ok === false) throw new Error('rename refused')
    } catch (error) {
      renameGuard.current = false
      diagnostics.record('action.rename_failed', 'warn')
      notify(t0('renameFailed'), 'error')
      setRenamingId(id)
      setRenameDraft(title)
    }
  }

  function cancelRename() {
    cancelEdit.current = true
    renameGuard.current = true
    setRenamingId(null)
  }

  function onRenameBlur() {
    if (cancelEdit.current) {
      cancelEdit.current = false
      return
    }
    void commitRename()
  }

  function onRenameKeyDown(event) {
    if (event.key === 'Enter') {
      event.preventDefault()
      void commitRename()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      cancelRename()
    }
  }

  function openRowMenu(event, row) {
    event.stopPropagation()
    event.preventDefault()
    setMenuOpen(false)
    setProjectMenu(false)
    const box = rootRect()
    let button = { bottom: box.top + 32, left: box.left, right: box.left + box.width }
    try {
      if (event.currentTarget && typeof event.currentTarget.getBoundingClientRect === 'function') {
        button = event.currentTarget.getBoundingClientRect()
      }
    } catch {
      // fallback above
    }
    const height = viewportHeight()
    const fixedTop = Math.max(8, Math.min(Math.round(button.bottom + 4), height - 280))
    setRowMenu({
      id: row.id,
      inlineTop: Math.round(button.bottom - box.top + 4),
      fixedTop,
      left: Math.round(box.left - 6),
      width: Math.max(180, Math.round(box.width + 12)),
      maxHeight: Math.max(160, height - fixedTop - 8),
    })
  }

  function runRowMenuEntry(entry) {
    setRowMenu(null)
    if (entry && typeof entry.run === 'function') entry.run()
  }

  function onRowClick(event, row) {
    if (dragCtlRef.current && dragCtlRef.current.shouldIgnoreClick && dragCtlRef.current.shouldIgnoreClick()) return
    if (archivedSet.has(row.id)) return
    if (renamingId === row.id) return
    openSessionSafe(row.id)
  }

  function onRowDoubleClick(event, row) {
    if (event && typeof event.preventDefault === 'function') event.preventDefault()
    if (dragCtlRef.current && dragCtlRef.current.shouldIgnoreClick && dragCtlRef.current.shouldIgnoreClick()) return
    if (archivedSet.has(row.id) || !canRenameRow(row)) return
    startRowRename(row)
  }

  function onRowKeyDown(event, row) {
    if (event.target !== event.currentTarget) return
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      if (!searchActive) moveSessionByOffset(row, event.key === 'ArrowUp' ? -1 : 1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      if (archivedSet.has(row.id)) return
      event.preventDefault()
      openSessionSafe(row.id)
    }
  }

  function onProjectRowKeyDown(event, project) {
    if (event.target !== event.currentTarget) return
    if (event.altKey && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) {
      event.preventDefault()
      moveProjectByOffset(project, event.key === 'ArrowUp' ? -1 : 1)
      return
    }
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      switchTo(project)
    }
  }

  function onRowSearchChange(value) {
    setSearchQuery(value)
  }

  function clearSearch() {
    setSearchQuery('')
    setSearchData(EMPTY_SEARCH)
  }

  function startDrag(event, meta) {
    if (!dragCtlRef.current) return
    if (meta && meta.kind === 'session') setMenuOpen(false)
    setRowMenu(null)
    setProjectMenu(false)
    dragCtlRef.current.press(event, meta)
  }

  function restoreProjectOrder(previousProject) {
    const current = orderRef.current
    const next = { ...current, project: previousProject }
    if (!persistOrder(next)) return
    setOrder(next)
  }

  function restoreSessionOrder(projectKey, previousEntry) {
    const current = orderRef.current
    const sessions = { ...current.sessions }
    if (previousEntry) sessions[projectKey] = { mode: previousEntry.mode, ids: previousEntry.ids.slice() }
    else delete sessions[projectKey]
    const next = { ...current, sessions }
    if (!persistOrder(next)) return
    setOrder(next)
  }

  function commitProjectMove(sourceId, targetId, half) {
    const source = orderedProjects.find((project) => project.key === sourceId)
    const target = orderedProjects.find((project) => project.key === targetId)
    if (!source || !target) return
    const sourceTier = projectTierOf(source)
    const targetTier = projectTierOf(target)
    if (sourceTier !== targetTier || (sourceTier !== 'favorites' && sourceTier !== 'ordinary')) return
    const base = seedProjectOrder(orderedProjects)
    const nextIds = moveId(base, sourceId, targetId, half)
    if (nextIds.length === base.length && nextIds.every((id, index) => id === base[index])) return
    const previousProject = orderRef.current.project
    const next = { ...orderRef.current, project: { mode: 'manual', ids: nextIds } }
    if (!persistOrder(next)) return
    setOrder(next)
    const message = previousProject && previousProject.mode === 'manual' ? t0('orderSaved') : t0('sortSwitchedManual')
    notify(message, 'success', {
      label: t0('undo'),
      onClick: () => restoreProjectOrder(previousProject),
    })
  }

  function commitSessionMove(sourceId, targetId, half) {
    if (!selected) return
    const source = orderedAllRows.find((row) => row.id === sourceId)
    const target = orderedAllRows.find((row) => row.id === targetId)
    if (!source || !target) return
    if (source.blank || target.blank || archivedSet.has(sourceId) || archivedSet.has(targetId)) return
    const sourceTier = sessionTierOf(source)
    const targetTier = sessionTierOf(target)
    if (sourceTier !== targetTier || sourceTier === 'archived') return
    const base = seedSessionOrder(orderedAllRows)
    const ids = moveId(base, sourceId, targetId, half)
    if (ids.length === base.length && ids.every((id, index) => id === base[index])) return
    const projectKey = selected.key
    const currentEntry = orderRef.current.sessions[projectKey]
    const previousEntry = currentEntry
      ? { mode: currentEntry.mode, ids: currentEntry.ids.slice() }
      : undefined
    const next = {
      ...orderRef.current,
      sessions: { ...orderRef.current.sessions, [projectKey]: { mode: 'manual', ids } },
    }
    if (!persistOrder(next)) return
    setOrder(next)
    const message = previousEntry && previousEntry.mode === 'manual' ? t0('orderSaved') : t0('sortSwitchedManual')
    notify(message, 'success', {
      label: t0('undo'),
      onClick: () => restoreSessionOrder(projectKey, previousEntry),
    })
  }

  function handleDragCommit(move) {
    if (!move) return
    if (move.kind === 'project') commitProjectMove(move.id, move.targetId, move.half)
    else if (move.kind === 'session') commitSessionMove(move.id, move.targetId, move.half)
  }
  dragCommitRef.current = handleDragCommit

  function toggleProjectSort() {
    if (projectMode === 'manual') {
      const next = { ...orderRef.current, project: { mode: 'recent', ids: orderRef.current.project.ids.slice() } }
      if (!persistOrder(next)) return
      setOrder(next)
      notify(t0('sortSwitchedRecent'), 'info')
      return
    }
    const existing = orderRef.current.project.ids
    const ids = existing && existing.length > 0 ? existing.slice() : seedProjectOrder(orderedProjects)
    const next = { ...orderRef.current, project: { mode: 'manual', ids } }
    if (!persistOrder(next)) return
    setOrder(next)
    notify(t0('sortSwitchedManual'), 'info')
  }

  function toggleSessionSort() {
    if (!selected) return
    const key = selected.key
    const entry = orderRef.current.sessions[key]
    let nextEntry
    if (entry && entry.mode === 'manual') {
      nextEntry = { mode: 'recent', ids: Array.isArray(entry.ids) ? entry.ids.slice() : [] }
    } else {
      const ids = entry && Array.isArray(entry.ids) && entry.ids.length > 0
        ? entry.ids.slice()
        : seedSessionOrder(orderedAllRows)
      nextEntry = { mode: 'manual', ids }
    }
    const next = { ...orderRef.current, sessions: { ...orderRef.current.sessions, [key]: nextEntry } }
    if (!persistOrder(next)) return
    setOrder(next)
    notify(nextEntry.mode === 'manual' ? t0('sortSwitchedManual') : t0('sortSwitchedRecent'), 'info')
  }

  function moveProjectByOffset(project, offset) {
    if (!project || project.isUngrouped || filter.trim() !== '') return
    const tier = projectTierOf(project)
    if (tier !== 'favorites' && tier !== 'ordinary') return
    const tierRows = orderedProjects.filter((candidate) => projectTierOf(candidate) === tier)
    const index = tierRows.findIndex((candidate) => candidate.key === project.key)
    if (index === -1) return
    const target = tierRows[index + offset]
    if (!target) return
    commitProjectMove(project.key, target.key, offset < 0 ? 'before' : 'after')
  }

  function moveSessionByOffset(row, offset) {
    if (!row || row.blank || archivedSet.has(row.id)) return
    const tier = sessionTierOf(row)
    if (tier !== 'pinned' && tier !== 'ordinary') return
    const tierRows = orderedAllRows.filter((candidate) => !candidate.blank && !archivedSet.has(candidate.id) && sessionTierOf(candidate) === tier)
    const index = tierRows.findIndex((candidate) => candidate.id === row.id)
    if (index === -1) return
    const target = tierRows[index + offset]
    if (!target) return
    commitSessionMove(row.id, target.id, offset < 0 ? 'before' : 'after')
  }

  function rowMenuModelFor() {
    if (!rowMenu) return null
    const row = orderedAllRows.find((candidate) => candidate.id === rowMenu.id)
      || allProjectRows.find((candidate) => candidate.id === rowMenu.id)
    if (!row) return null
    const archived = archivedSet.has(row.id)
    const pinned = pinnedSet.has(row.id)
    const entries = []
    if (archived) {
      if (canArchiveRow(row)) entries.push({ key: 'unarchive', label: t0('unarchive'), run: () => { void unarchiveRow(row) } })
    } else {
      if (canPinRow(row)) entries.push({ key: 'pin', label: pinned ? t0('unpin') : t0('pin'), run: () => { void togglePin(row) } })
      if (canRenameRow(row)) entries.push({ key: 'rename', label: t0('rename'), run: () => startRowRename(row) })
      if (canForkRow(row)) entries.push({ key: 'fork', label: t0('fork'), run: () => { void forkSession(row) } })
      entries.push({ key: 'copy', label: t0('copyId'), run: () => { void copySessionId(row) } })
      entries.push({
        key: 'assign',
        label: t0('scopeSessionAssign'),
        run: () => {
          setRowMenu(null)
          setEditingSafe({ mode: 'session', sessionId: row.id })
        },
      })
      if (!row.blank) {
        entries.push({ key: 'up', label: t0('moveUp'), run: () => moveSessionByOffset(row, -1) })
        entries.push({ key: 'down', label: t0('moveDown'), run: () => moveSessionByOffset(row, 1) })
      }
      if (canArchiveRow(row)) entries.push({ key: 'archive', label: t0('archive'), run: () => { void archiveSession(row) } })
      if (sessionRules[row.id] !== undefined) {
        entries.push({ key: 'follow', label: t0('scopeSessionFollow'), run: () => clearSessionAssign(row.id) })
      }
    }
    return { row, entries }
  }
  const rowMenuModel = rowMenuModelFor()

  function exportBackupFile() {
    try {
      const data = collectData()
      const payload = exportBackup(data)
      const ok = downloadJson('project-scope-backup-' + VERSION + '-' + stamp() + '.json', payload)
      if (!ok) throw new Error('download unavailable')
      diagnostics.record('action.export_backup', 'info')
      notify(t0('exportBackupDone'), 'success')
    } catch {
      diagnostics.record('action.export_backup_failed', 'warn')
      notify(t0('exportBackupFailed'), 'error')
    }
  }

  async function copyDiagnostics() {
    const copied = await copyText(JSON.stringify(makeReport(), null, 2))
    if (copied) {
      diagnostics.record('action.copy_diagnostics', 'info')
      notify(t0('diagCopied'), 'success')
    } else {
      notify(t0('diagCopyFailed'), 'error')
    }
  }

  function downloadDiagnostics() {
    try {
      const ok = downloadJson('project-scope-diagnostics-' + VERSION + '-' + stamp() + '.json', makeReport())
      if (!ok) throw new Error('download unavailable')
      diagnostics.record('action.download_diagnostics', 'info')
      notify(t0('diagDownloaded'), 'success')
    } catch {
      notify(t0('diagCopyFailed'), 'error')
    }
  }

  function triggerImport() {
    try {
      if (fileInputRef.current && typeof fileInputRef.current.click === 'function') fileInputRef.current.click()
    } catch {
      // Ignore; the file picker simply stays closed.
    }
  }

  async function onImportFile(event) {
    const input = event && event.target
    const file = input && input.files && input.files[0]
    if (!file) return
    try {
      if (file.size > MAX_BACKUP_CHARS) {
        notify(t0('importBackupTooLarge'), 'error')
        return
      }
      const text = await file.text()
      const parsed = parseBackupText(text)
      if (!parsed.ok) {
        diagnostics.record('backup.invalid', 'warn')
        notify(parsed.code === 'backup.too_large' ? t0('importBackupTooLarge') : t0('importBackupInvalid'), 'error')
        return
      }
      const summary = interpolate(t0('importSummary'), parsed.counts)
      if (!confirmDialog(t0('importBackupPrompt') + '\n\n' + summary)) return
      const result = applyBackup(persistence.storage, parsed.data)
      if (!result.ok) {
        diagnostics.record('action.import_failed', 'error')
        notify(t0('importBackupFailed'), 'error')
        return
      }
      persistence.clearBlocked()
      setFavorites(parsed.data.favorites)
      setRules(parsed.data.rules)
      setTitles(parsed.data.titles)
      setSessionRules(parsed.data.sessionRules)
      setOrder(parsed.data.order)
      setSelectedId(parsed.data.selectedId)
      setEditing(null)
      setMenuOpen(false)
      setProjectMenu(false)
      setRowMenu(null)
      setSearchQuery('')
      setSearchData(EMPTY_SEARCH)
      setRenamingId(null)
      diagnostics.record('action.import_backup', 'info')
      notify(t0('importBackupDone'), 'success')
    } catch {
      diagnostics.record('action.import_failed', 'error')
      notify(t0('importBackupFailed'), 'error')
    } finally {
      if (input) input.value = ''
    }
  }

  function resetSorts() {
    const next = { ...orderRef.current, project: { mode: 'recent', ids: [] }, sessions: {} }
    if (!persistOrder(next)) return
    setOrder(next)
    notify(t0('resetSortsDone'), 'success')
    diagnostics.record('action.reset_sorts', 'info')
  }

  function resetEverything() {
    if (!confirmDialog(t0('resetAllConfirm'))) return
    const result = resetAll(persistence.storage)
    if (!result.ok) {
      diagnostics.record('action.reset_failed', 'error')
      notify(t0('resetFailed'), 'error')
      return
    }
    persistence.clearBlocked()
    persistence.clearIssues()
    setFavorites([])
    setRules({})
    setTitles({})
    setSessionRules({})
    setOrder(defaultOrder())
    setSelectedId(null)
    setEditing(null)
    setMenuOpen(false)
    setProjectMenu(false)
    setRowMenu(null)
    setRenamingId(null)
    setRenamingHeader(false)
    setRenamingProject(null)
    setSearchQuery('')
    setSearchData(EMPTY_SEARCH)
    diagnostics.record('action.reset_all', 'info')
    notify(t0('resetAllDone'), 'success')
  }

  function bindMenuScroll(node) {
    if (!node || node.__psxWheel === true) return
    node.__psxWheel = true
    node.addEventListener('wheel', (event) => {
      if (node.scrollHeight <= node.clientHeight) return
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? node.clientHeight : 1
      const max = node.scrollHeight - node.clientHeight
      const next = Math.max(0, Math.min(max, node.scrollTop + event.deltaY * unit))
      if (next === node.scrollTop) return
      node.scrollTop = next
      event.preventDefault()
      event.stopPropagation()
    }, { passive: false })
  }

  React.useEffect(() => {
    let timer = null
    const tick = () => setNow(Date.now())
    const start = () => {
      if (timer === null && typeof window !== 'undefined' && typeof window.setInterval === 'function') {
        timer = window.setInterval(tick, 30000)
      }
    }
    const stop = () => {
      if (timer !== null && typeof window !== 'undefined' && typeof window.clearInterval === 'function') {
        window.clearInterval(timer)
        timer = null
      }
    }
    const onVisibility = () => {
      try {
        if (document.visibilityState === 'hidden') stop()
        else {
          tick()
          start()
        }
      } catch {
        // ignore
      }
    }
    start()
    try {
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('visibilitychange', onVisibility)
      }
    } catch {
      // ignore
    }
    return () => {
      stop()
      try {
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('visibilitychange', onVisibility)
        }
      } catch {
        // ignore
      }
    }
  }, [])

  React.useEffect(() => {
    if (!(menuOpen || projectMenu || rowMenu !== null || editing !== null || renamingHeader)) return undefined
    const close = (event) => {
      const target = event.target
      const root = rootRef.current
      const overlay = overlayRef.current
      const insideRoot = root && typeof root.contains === 'function' && root.contains(target)
      const insideOverlay = overlay && typeof overlay.contains === 'function' && overlay.contains(target)
      if (!insideRoot && !insideOverlay) {
        setMenuOpen(false)
        setRowMenu(null)
        setProjectMenu(false)
      }
    }
    const escape = (event) => {
      if (event.key !== 'Escape') return
      setMenuOpen(false)
      setRowMenu(null)
      setProjectMenu(false)
      setEditing(null)
      setRenamingHeader(false)
      setRenamingProject(null)
    }
    try {
      if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
        document.addEventListener('mousedown', close)
        document.addEventListener('keydown', escape)
      }
    } catch {
      // ignore
    }
    return () => {
      try {
        if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
          document.removeEventListener('mousedown', close)
          document.removeEventListener('keydown', escape)
        }
      } catch {
        // ignore
      }
    }
  }, [menuOpen, projectMenu, rowMenu, editing, renamingHeader])

  React.useEffect(() => {
    if (!menuOpen) setFilter('')
  }, [menuOpen])

  React.useEffect(() => {
    setRowMenu(null)
    if (lastProjectRef.current !== resolvedKey) {
      lastProjectRef.current = resolvedKey
      setSearchQuery('')
      setSearchData(EMPTY_SEARCH)
      setRenamingId(null)
    }
  }, [resolvedKey])

  React.useEffect(() => {
    if (resolvedKey === null || resolvedKey === undefined) return
    if (resolvedKey !== selectedId) setSelectedId(resolvedKey)
  }, [resolvedKey, selectedId])

  React.useEffect(() => {
    if (resolvedKey === null || resolvedKey === undefined) return
    const result = persistence.save('selected', resolvedKey)
    if (!result.ok) diagnostics.record('storage.write_failed', 'warn')
  }, [resolvedKey])

  React.useEffect(() => {
    let cancelled = false
    if (!desktopFiles || typeof desktopFiles.canOpen !== 'function') {
      setCanReveal(false)
      return undefined
    }
    Promise.resolve()
      .then(() => desktopFiles.canOpen())
      .then((result) => {
        if (!cancelled) setCanReveal(Boolean(result && result.ok && result.value))
      })
      .catch(() => {
        if (!cancelled) setCanReveal(false)
      })
    return () => { cancelled = true }
  }, [desktopFiles])

  React.useEffect(() => {
    diagnostics.setLifecycle({ mounted: true })
    return () => { diagnostics.setLifecycle({ mounted: false }) }
  }, [diagnostics])

  React.useEffect(() => {
    const next = {
      available: persistence.available,
      counts,
      issues: persistence.issueCount(),
    }
    const previous = reportedRef.current.storage
    if (previous
      && previous.available === next.available
      && previous.issues === next.issues
      && JSON.stringify(previous.counts) === JSON.stringify(next.counts)) {
      return
    }
    reportedRef.current.storage = next
    diagnostics.setStorage(next)
  }, [counts, diagnostics])

  React.useEffect(() => {
    const previous = reportedRef.current.capabilities
    if (previous && Object.keys(capabilities).every((key) => previous[key] === capabilities[key])) return
    reportedRef.current.capabilities = { ...capabilities }
    diagnostics.setLifecycle({ capabilities })
  }, [capabilities, diagnostics])

  React.useEffect(() => {
    if (!hasRpc(connection)) {
      if (bridgeRef.current.info !== 'missing') {
        bridgeRef.current.info = 'missing'
        diagnostics.record('bridge.rpc_missing', 'warn')
      }
      return undefined
    }
    const controller = new AbortController()
    fetchHostInfo(connection, controller.signal).then((info) => {
      if (controller.signal.aborted) return
      if (info && info.bridge === 'ready') {
        if (typeof info.dshVersion === 'string' && bridgeRef.current.dshVersion !== info.dshVersion) {
          bridgeRef.current.dshVersion = info.dshVersion
          diagnostics.setInfo({ dshVersion: info.dshVersion })
        }
        if (bridgeRef.current.info !== 'ok') {
          bridgeRef.current.info = 'ok'
          diagnostics.record('bridge.info_ok', 'info')
        }
      } else if (bridgeRef.current.info !== 'failed') {
        bridgeRef.current.info = 'failed'
        diagnostics.record('bridge.info_failed', 'warn')
      }
    })
    return () => controller.abort()
  }, [connection, diagnostics])

  React.useEffect(() => {
    if (!hasRpc(connection)) return undefined
    if (typeof window === 'undefined'
      || typeof window.setTimeout !== 'function'
      || typeof window.setInterval !== 'function'
      || typeof window.clearInterval !== 'function') return undefined
    const controller = new AbortController()
    let busy = false
    const push = () => {
      if (busy || controller.signal.aborted) return
      busy = true
      void pushDiagnostics(connection, makeReport(), controller.signal).then((result) => {
        busy = false
        if (controller.signal.aborted) return
        const key = result && result.ok ? 'ok' : 'failed_' + ((result && result.reason) || 'unknown')
        if (bridgeRef.current.push === key) return
        bridgeRef.current.push = key
        if (key === 'ok') diagnostics.record('bridge.connected', 'info')
        else diagnostics.record('bridge.push_' + key, 'warn')
      })
    }
    const timer = window.setTimeout(push, 300)
    // A snapshot older than five minutes is reported as stale, so a live page
    // renews it well inside that window even when nothing else changes.
    const heartbeat = window.setInterval(push, 120000)
    return () => {
      window.clearTimeout(timer)
      window.clearInterval(heartbeat)
      controller.abort()
    }
  }, [diagState && diagState.rev, diagnostics, connection])

  React.useEffect(() => {
    if (!notice) return undefined
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') return undefined
    const id = notice.id
    const timer = window.setTimeout(() => {
      setNotice((current) => (current && current.id === id ? null : current))
    }, 8000)
    return () => window.clearTimeout(timer)
  }, [notice])

  React.useEffect(() => {
    if (!searchActive || !selected) {
      setSearchData(EMPTY_SEARCH)
      return undefined
    }
    const query = searchQuery.trim()
    const project = selected
    const projectIds = new Set(project.sessionIds)
    const activeRows = project.sessionIds.map((id) => byId[id]).filter((row) => row && !archivedSet.has(row.id))
    const localTitles = titleMatches(activeRows, query)
    const supported = typeof (sessionsService && sessionsService.searchStream) === 'function'
    const allowed = supported && canSearchHost
    setSearchData({ loading: allowed, error: false, title: localTitles, content: [] })
    if (!allowed) return undefined
    let cancelled = false
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        let content = []
        let hostTitles = []
        const seen = new Set(localTitles.map((item) => item.row.id))
        for await (const frame of sessionsService.searchStream({ query, archived: 'exclude' }, controller.signal)) {
          if (cancelled) break
          if (!frame || frame.type !== 'matches' || !Array.isArray(frame.items)) continue
          const matched = hostMatches(frame.items, { rowsById: byId, projectIds, archivedIds: archivedSet, limit: 50 })
          for (const item of matched.titles) {
            if (seen.has(item.row.id)) continue
            seen.add(item.row.id)
            hostTitles.push(item)
          }
          for (const item of matched.content) {
            if (seen.has(item.row.id)) continue
            seen.add(item.row.id)
            content.push(item)
          }
        }
        if (cancelled) return
        setSearchData({
          loading: false,
          error: false,
          title: localTitles.concat(hostTitles).slice(0, 50),
          content: content.slice(0, 50),
        })
      } catch (error) {
        if (cancelled || (error && error.name === 'AbortError')) return
        setSearchData((previous) => ({ ...previous, loading: false, error: true }))
        diagnostics.record('search.failed', 'warn')
      }
    }, 120)
    return () => {
      cancelled = true
      clearTimeout(timer)
      controller.abort()
    }
  }, [searchQuery, resolvedKey, sessionsSnapshot, workspacesSnapshot, sessionRules, projects, canSearchHost])

  React.useEffect(() => () => {
    if (dragCtlRef.current) dragCtlRef.current.dispose()
  }, [])

  const c = {
    t: t0,
    portal: portalAvailable,
    wide,
    projects,
    orderedProjects,
    filteredProjects,
    selected,
    selectedKey: resolvedKey,
    currentSessionId,
    projectTitle,
    projectTierOf,
    favoriteSet,
    visibleCount,
    projectActivity,
    projectStatus,
    relativeTime: relativeTimeFor,
    sessionTitle,
    sessionTierOf,
    isRowArchived: (row) => archivedSet.has(row.id),
    isRowPinned: (row) => pinnedSet.has(row.id),
    rowStatusInfo,
    rows,
    allProjectRows,
    orderedAllRows,
    showArchived,
    editing,
    renamingId,
    renameDraft,
    onRenameChange,
    onRenameBlur,
    onRenameKeyDown,
    renamingProject,
    projectDraft,
    renamingHeader,
    filter,
    setFilter,
    menuOpen,
    projectMenu,
    rowMenu,
    rowMenuModel,
    rowMenuPos: rowMenu,
    menuPos,
    projectMenuPos,
    overlayRef,
    bindMenuScroll,
    bindScrollerRef,
    mergeTargets,
    hasAddProject: canAddProject,
    addProjectSupported: hasAddProject,
    hasEditProject,
    hasRemoveProject,
    hasSearch,
    hasCustomTitle,
    canReveal: canRevealFolder,
    canRenameSession,
    canCreateInProject,
    canNewSession,
    projectWorkspaceId,
    canEditWorkspace,
    canRemoveProject,
    canPinRow,
    canArchiveRow,
    canRenameRow,
    canForkRow,
    sessionTriggerProps,
    projectSortMode: projectMode,
    sessionSortMode,
    search,
    capabilities,
    diag,
    drag,
    startDrag,
    projectDragEnabled: filter.trim() === '',
    sessionDragEnabled: !searchActive && renamingId === null,
    toggleProjectList,
    closeProjectList,
    toggleProjectMenu,
    closeProjectMenu,
    switchTo,
    newSession,
    addProject,
    editWorkspace,
    editSelectedWorkspace,
    revealPath,
    revealSelected,
    startHeaderRename,
    setProjectDraft,
    commitHeaderRename,
    cancelHeaderRename,
    onHeaderRenameBlur,
    startProjectRename,
    onProjectRenameBlur,
    onProjectRenameKeyDown,
    resetProjectTitle,
    toggleFavorite,
    openAssignment,
    openMergeSelected,
    openDiagnostics,
    closeEditor,
    mergeProjectInto,
    detachMember,
    resetScope,
    assignSession,
    clearSessionAssign,
    removeProject,
    setSelectedId,
    setEditing: setEditingSafe,
    togglePin,
    unarchiveRow,
    toggleShowArchived: () => setShowArchived((value) => !value),
    openRowMenu,
    runRowMenuEntry,
    onRowClick,
    onRowDoubleClick,
    onRowKeyDown,
    onProjectRowKeyDown,
    openSession: openSessionSafe,
    setSearchQuery: onRowSearchChange,
    clearSearch,
    toggleProjectSort,
    toggleSessionSort,
    exportBackup: exportBackupFile,
    copyDiagnostics,
    downloadDiagnostics,
    triggerImport,
    onImportFile,
    resetSorts,
    resetAll: resetEverything,
    importInputRef: fileInputRef,
  }

  const projectMenuNode = renderProjectMenu(c)
  const projectListNode = renderProjectListMenu(c)
  const rowMenuNode = rowMenuModel ? renderRowMenu(c) : null
  const headerNode = renderHeader(c)
  const toolbarNode = selected ? renderSessionToolbar(c) : null
  const areaNode = renderSessionArea(c)

  const footerNewWorkspace = selected ? projectWorkspaceId(selected) : null
  const footerNewUnavailable = !selected || !footerNewWorkspace
  const footerNewTitle = canNewSession
    ? t0('newSession')
    : footerNewUnavailable
      ? t0('newSessionUnavailable')
      : t0('newSessionDenied')
  const footerButtonNew = h('button', {
    type: 'button',
    className: 'psx-new',
    onClick: newSession,
    disabled: !canNewSession,
    title: footerNewTitle,
  }, icons.plus(), h('span', null, t0('newSession')))

  const footerNode = h('div', { className: 'psx-footer' },
    footerButtonNew,
    h('button', {
      type: 'button',
      className: 'psx-ghost',
      'aria-pressed': showArchived,
      disabled: !selected,
      title: showArchived ? t0('hideArchived') : t0('showArchived'),
      onClick: c.toggleShowArchived,
    }, showArchived ? t0('hideArchived') : t0('showArchived')),
    h('button', {
      type: 'button',
      className: 'psx-icon-btn psx-diag-btn',
      title: t0('diagnosticsOpen'),
      'aria-label': t0('diagnosticsOpen'),
      onClick: openDiagnostics,
    }, icons.info()))

  const noticeNode = notice
    ? h('div', {
        className: 'psx-toast',
        role: notice.tone === 'error' ? 'alert' : 'status',
        'data-tone': notice.tone,
      },
      h('span', { className: 'psx-toast-text' }, notice.message),
      notice.action
        ? h('button', {
            type: 'button',
            className: 'psx-toast-action',
            onClick: () => {
              const action = notice.action
              setNotice(null)
              if (action && typeof action.onClick === 'function') action.onClick()
            },
          }, notice.action.label)
        : null,
      h('button', {
        type: 'button',
        className: 'psx-icon-btn psx-toast-close',
        title: t0('cancel'),
        'aria-label': t0('cancel'),
        onClick: () => setNotice(null),
      }, icons.close()))
    : null

  const ghostNode = drag
    ? h('div', {
        className: 'psx-drag-ghost',
        'aria-hidden': true,
        style: {
          left: Math.max(4, drag.x + 14),
          top: Math.max(4, drag.y - 16),
        },
      }, h('span', { className: 'psx-grip psx-grip-static' }, icons.grip()),
      h('span', { className: 'psx-drag-ghost-label' }, drag.label || ''))
    : null

  const wrapPortal = (node) => {
    if (!node || !portalAvailable) return node
    return h(DocumentPortalLayer, { useDocumentPortal: props.useDocumentPortal }, node)
  }

  if (editing !== null) {
    const panel = editing.mode === 'diagnostics' ? renderDiagnostics({ ...c, ...diagCtx }) : renderAssignment(c)
    return h('div', {
      className: 'psx-root',
      ref: rootRef,
      'data-wide': wide ? 'true' : 'false',
    }, h('style', null, styles), panel, noticeNode)
  }

  return h('div', {
    className: 'psx-root',
    ref: rootRef,
    'data-wide': wide ? 'true' : 'false',
  },
  h('style', null, styles),
  headerNode,
  toolbarNode,
  areaNode,
  footerNode,
  wrapPortal(rowMenuNode),
  wrapPortal(projectMenuNode),
  wrapPortal(projectListNode),
  wrapPortal(ghostNode),
  noticeNode)
}

module.exports = { ProjectScope }
