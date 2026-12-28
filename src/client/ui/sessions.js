'use strict'

const React = require('react')
const h = React.createElement
const icons = require('./icons.js')
const { cx } = require('./helpers.js')

function portalStyle(c, position) {
  if (!c.portal || !position) return undefined
  return {
    position: 'fixed',
    left: position.left,
    top: position.fixedTop,
    width: position.width,
    maxHeight: position.maxHeight,
    right: 'auto',
    marginTop: 0,
    zIndex: 1000,
  }
}

function renderSessionToolbar(c) {
  if (!c.selected) return null
  const t = c.t
  const mode = c.sessionSortMode === 'manual' ? t('sortManual') : t('sortRecent')
  const search = c.search
  return h('div', { className: 'psx-toolbar' },
    h('div', { className: 'psx-search-wrap' },
      h('span', { className: 'psx-search-icon' }, icons.search()),
      h('input', {
        className: 'psx-search',
        value: search.query,
        placeholder: t('searchSessions'),
        'aria-label': t('searchSessions'),
        onChange: (event) => c.setSearchQuery(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            c.clearSearch()
          }
        },
      }),
      search.query !== ''
        ? h('button', {
            type: 'button',
            className: 'psx-icon-btn psx-search-clear',
            title: t('searchClear'),
            'aria-label': t('searchClear'),
            onClick: c.clearSearch,
          }, icons.close())
        : null),
    h('button', {
      type: 'button',
      className: 'psx-ghost psx-sort-btn',
      title: t('sortSessionHint'),
      'aria-label': t('sortSessionHint'),
      onClick: c.toggleSessionSort,
    }, icons.sort(), h('span', null, mode)))
}

function searchRow(c, item, group) {
  const row = item.row
  const trigger = c.sessionTriggerProps(row, { onKeyDown: (event) => c.onRowKeyDown(event, row) })
  return h('div', {
    key: group + ':' + row.id,
    role: 'listitem',
    className: 'psx-row psx-search-row',
    tabIndex: 0,
    title: c.sessionTitle(row),
    ...trigger,
    onClick: (event) => c.onRowClick(event, row),
  },
  h('span', { className: 'psx-search-badge', 'aria-hidden': true }, icons.search()),
  h('span', { className: 'psx-search-main' },
    h('span', { className: 'psx-title' }, c.sessionTitle(row)),
    item.snippet ? h('span', { className: 'psx-search-snippet' }, item.snippet) : null),
  h('span', { className: 'psx-time' }, c.relativeTime(row)))
}

function renderSearchArea(c) {
  const t = c.t
  const search = c.search
  const blocks = []
  if (search.titleMatches.length > 0) {
    blocks.push(h('div', { key: 'title-head', className: 'psx-search-group' }, t('searchTitleMatches')))
    for (const item of search.titleMatches) blocks.push(searchRow(c, item, 'title'))
  }
  if (search.contentMatches.length > 0) {
    blocks.push(h('div', { key: 'content-head', className: 'psx-search-group' }, t('searchContentMatches')))
    for (const item of search.contentMatches) blocks.push(searchRow(c, item, 'content'))
  }
  const notes = []
  if (search.loading) notes.push(h('div', { key: 'loading', className: 'psx-search-note' }, t('searchSearching')))
  if (search.error) notes.push(h('div', { key: 'error', className: 'psx-search-note psx-search-warn' }, t('searchFailed')))
  else if (!search.supported) notes.push(h('div', { key: 'unsupported', className: 'psx-search-note' }, t('searchUnavailable')))
  else if (!search.hostAllowed) notes.push(h('div', { key: 'permission', className: 'psx-search-note' }, t('searchPermissionDenied')))
  if (blocks.length === 0 && notes.length === 0) {
    blocks.push(h('div', { key: 'empty', className: 'psx-empty' }, t('searchNoResults')))
  }
  return h('div', {
    className: 'psx-list',
    role: 'list',
    ref: c.bindScrollerRef,
  }, blocks.length > 0 ? blocks : null, notes.length > 0
    ? h('div', { className: 'psx-search-notes' }, notes)
    : null)
}

function statusCell(c, row) {
  const info = c.rowStatusInfo(row)
  if (info.tone === 'pending') {
    return h('span', { className: 'psx-status psx-status-pending', title: info.label, 'aria-label': info.label })
  }
  if (info.tone === 'failed') {
    return h('span', { className: 'psx-status psx-status-failed', title: info.label, 'aria-label': info.label })
  }
  if (info.tone === 'running') {
    return h('span', { className: 'psx-spinner', title: info.label, 'aria-label': info.label })
  }
  if (info.tone === 'done') {
    return h('span', { className: 'psx-status psx-status-done', title: info.label, 'aria-label': info.label })
  }
  return h('span', { className: 'psx-status' })
}

function renderSessionRows(c) {
  const t = c.t
  return c.rows.map((row) => {
    if (c.renamingId === row.id) {
      return h('div', { key: row.id, className: 'psx-rename' },
        h('input', {
          autoFocus: true,
          value: c.renameDraft,
          title: t('renameHint'),
          'aria-label': t('renameTitle'),
          onChange: c.onRenameChange,
          onBlur: c.onRenameBlur,
          onKeyDown: c.onRenameKeyDown,
        }))
    }
    const archived = c.isRowArchived(row)
    const pinned = c.isRowPinned(row)
    const tier = c.sessionTierOf(row)
    const canDrag = c.sessionDragEnabled && !row.blank && !archived && (tier === 'pinned' || tier === 'ordinary')
    const dragging = Boolean(c.drag && c.drag.kind === 'session' && c.drag.id === row.id)
    const dropping = c.drag && c.drag.kind === 'session' && c.drag.target && c.drag.target.id === row.id
    const trigger = c.sessionTriggerProps(row, { onKeyDown: (event) => c.onRowKeyDown(event, row) })
    const actions = []
    if (archived) {
      if (c.canArchiveRow(row)) {
        actions.push(h('button', {
          key: 'unarchive',
          type: 'button',
          className: 'psx-icon-btn',
          title: t('unarchive'),
          'aria-label': t('unarchive'),
          onClick: () => c.unarchiveRow(row),
        }, icons.unarchive()))
      }
    } else {
      if (c.canPinRow(row)) {
        actions.push(h('button', {
          key: 'pin',
          type: 'button',
          className: 'psx-icon-btn',
          title: pinned ? t('unpin') : t('pin'),
          'aria-label': pinned ? t('unpin') : t('pin'),
          onClick: () => c.togglePin(row),
        }, icons.pin(pinned)))
      }
      actions.push(h('button', {
        key: 'more',
        type: 'button',
        className: 'psx-icon-btn',
        title: t('more'),
        'aria-label': t('more'),
        'aria-haspopup': 'menu',
        onClick: (event) => c.openRowMenu(event, row),
      }, icons.more()))
    }
    return h('div', {
      key: row.id,
      role: 'listitem',
      className: cx(
        'psx-row',
        dragging && 'psx-dragging',
        dropping && c.drag.target.half === 'before' && 'psx-drop-before',
        dropping && c.drag.target.half === 'after' && 'psx-drop-after',
      ),
      'data-current': row.id === c.currentSessionId,
      'data-archived': archived,
      'data-psx-drag-row': canDrag ? row.id : undefined,
      'data-psx-drag-tier': canDrag ? tier : undefined,
      tabIndex: 0,
      title: c.sessionTitle(row),
      'aria-keyshortcuts': canDrag ? 'Alt+ArrowUp Alt+ArrowDown' : undefined,
      ...trigger,
      onClick: (event) => c.onRowClick(event, row),
      onDoubleClick: (event) => c.onRowDoubleClick(event, row),
    },
    canDrag
      ? h('span', {
          className: 'psx-grip',
          role: 'img',
          'aria-label': t('dragHandle'),
          title: t('dragHint'),
          onPointerDown: (event) => c.startDrag(event, { kind: 'session', id: row.id, tier, label: c.sessionTitle(row) }),
          onClick: (event) => { event.stopPropagation(); event.preventDefault() },
          onDoubleClick: (event) => { event.stopPropagation(); event.preventDefault() },
          onContextMenu: (event) => { event.preventDefault(); event.stopPropagation() },
        }, icons.grip())
      : h('span', { className: 'psx-grip-spacer' }),
    statusCell(c, row),
    pinned ? h('span', { className: 'psx-pin-mark' }, icons.pin(true)) : null,
    h('span', { className: 'psx-title' }, c.sessionTitle(row)),
    h('span', { className: 'psx-time' }, c.relativeTime(row)),
    actions.length > 0
      ? h('div', { key: 'actions', className: 'psx-actions', onClick: (event) => event.stopPropagation() }, actions)
      : null)
  })
}

function renderSessionArea(c) {
  const t = c.t
  if (!c.selected) {
    const noProjects = c.projects.length === 0
    return h('div', { className: 'psx-empty psx-empty-cta' },
      h('p', { className: 'psx-empty-title' }, noProjects ? t('emptyAddProject') : t('noSessions')),
      noProjects
        ? (c.hasAddProject
            ? h('button', {
                type: 'button',
                className: 'psx-btn psx-btn-primary',
                onClick: c.addProject,
              }, icons.plus(), h('span', null, t('addProject')))
            : h('p', { className: 'psx-empty-hint' }, t(c.addProjectSupported ? 'addProjectDenied' : 'addProjectUnsupported')))
        : null,
      h('button', {
        type: 'button',
        className: 'psx-ghost',
        onClick: c.openDiagnostics,
      }, t('diagnosticsOpen')))
  }
  if (c.search.active) return renderSearchArea(c)
  return h('div', {
    className: 'psx-list',
    role: 'list',
    ref: c.bindScrollerRef,
    'data-psx-drag-container': 'sessions',
  },
  c.rows.length === 0
    ? h('div', { className: 'psx-empty' }, c.selected.isUngrouped ? t('ungroupedHint') : t('noSessions'))
    : renderSessionRows(c))
}

function renderRowMenu(c) {
  const model = c.rowMenuModel
  if (!model || !model.entries || model.entries.length === 0) return null
  const position = c.rowMenuPos
  const portaled = Boolean(c.portal && position)
  const style = portaled
    ? {
        position: 'fixed',
        left: position.left,
        top: position.fixedTop,
        width: position.width,
        maxHeight: position.maxHeight,
        right: 'auto',
        marginTop: 0,
        zIndex: 1000,
      }
    : { top: position ? position.inlineTop : 0 }
  return h('div', {
    ref: c.overlayRef,
    className: 'psx-rowmenu',
    role: 'menu',
    'data-psx-portal': portaled ? 'true' : undefined,
    style,
    onClick: (event) => event.stopPropagation(),
  }, model.entries.map((entry) => h('button', {
    key: entry.key,
    type: 'button',
    role: 'menuitem',
    className: 'psx-menu-item',
    onClick: (event) => {
      event.stopPropagation()
      c.runRowMenuEntry(entry, event)
    },
  }, entry.label)))
}

module.exports = { renderSessionToolbar, renderSessionArea, renderRowMenu, portalStyle }
