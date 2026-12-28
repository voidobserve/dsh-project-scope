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
    top: position.top,
    width: position.width,
    maxHeight: position.maxHeight,
    right: 'auto',
    marginTop: 0,
    zIndex: 1000,
  }
}

function renderHeader(c) {
  const t = c.t
  const selected = c.selected
  const canNew = Boolean(selected && selected.primaryWorkspaceId)
  const canManage = Boolean(selected && !selected.isUngrouped)

  const switcher = c.renamingHeader
    ? h('input', {
        className: 'psx-header-input',
        autoFocus: true,
        value: c.projectDraft,
        placeholder: t('scopeRename'),
        title: t('renameHint'),
        'aria-label': t('scopeRename'),
        onChange: (event) => c.setProjectDraft(event.target.value),
        onBlur: c.onHeaderRenameBlur,
        onKeyDown: (event) => {
          if (event.key === 'Enter') {
            event.preventDefault()
            c.commitHeaderRename()
          } else if (event.key === 'Escape') {
            event.preventDefault()
            c.cancelHeaderRename()
          }
        },
      })
    : h('button', {
        type: 'button',
        className: 'psx-switcher',
        'aria-expanded': c.menuOpen,
        'aria-haspopup': 'listbox',
        title: selected
          ? (selected.path || c.projectTitle(selected)) + ' · ' + t('scopeRenameHint')
          : t('switcherLabel'),
        onClick: c.toggleProjectList,
        onDoubleClick: c.startHeaderRename,
      },
      h('span', { className: 'psx-switcher-label' }, selected ? c.projectTitle(selected) : t('switcherLabel')),
      selected ? h('span', { className: 'psx-count' }, String(c.visibleCount(selected))) : null,
      h('span', { className: 'psx-caret' }, icons.caret()))

  return h('div', { className: 'psx-header', style: { position: 'relative', display: 'flex', alignItems: 'center', gap: 2 } },
    switcher,
    h('button', {
      type: 'button',
      className: 'psx-icon-btn psx-newinline',
      title: canNew ? t('newSession') : t('noSessions'),
      'aria-label': t('newSession'),
      disabled: !canNew,
      onClick: c.newSession,
    }, icons.plus()),
    h('button', {
      type: 'button',
      className: 'psx-icon-btn psx-manage',
      title: t('scopeTitle'),
      'aria-label': t('scopeTitle'),
      'aria-expanded': c.projectMenu,
      'aria-haspopup': 'menu',
      disabled: !canManage,
      onClick: c.toggleProjectMenu,
      onDoubleClick: (event) => event.preventDefault(),
    }, icons.menu()))
}

function renderProjectMenu(c) {
  if (!c.projectMenu || !c.selected || c.selected.isUngrouped) return null
  const t = c.t
  const selected = c.selected
  const items = []
  const item = (key, label, action, extra) => h('button', {
    key,
    type: 'button',
    role: 'menuitem',
    className: 'psx-menu-item',
    ...(extra || {}),
    onClick: (event) => {
      event.stopPropagation()
      action(event)
    },
  }, label)

  items.push(item('rename', t('scopeRename'), () => c.startHeaderRename()))
  if (c.mergeTargets.length > 0) items.push(item('merge', t('scopeMerge'), () => c.openMergeSelected()))
  if (c.hasEditProject && selected.primaryWorkspaceId) {
    items.push(item('folders', t('editProject'), () => c.editSelectedWorkspace()))
  }
  items.push(item('assignment', t('scopeTitle'), () => c.openAssignment()))
  items.push(item('add', t('addProject'), () => c.addProject()))
  items.push(item('diagnostics', t('diagnosticsOpen'), () => c.openDiagnostics()))
  items.push(h('div', { key: 'sep1', className: 'psx-menu-sep' }))
  if (c.canReveal) items.push(item('reveal', t('scopeReveal'), () => c.revealSelected()))
  if (c.hasRemoveProject) items.push(item('remove', t('scopeRemove'), () => c.removeProject(selected)))
  if (c.hasCustomTitle(selected)) items.push(item('resetTitle', t('scopeResetTitle'), () => c.resetProjectTitle(selected)))

  const portaled = Boolean(c.portal && c.projectMenuPos)
  return h('div', {
    ref: c.overlayRef,
    className: 'psx-projectmenu',
    role: 'menu',
    'data-psx-portal': portaled ? 'true' : undefined,
    style: portalStyle(c, c.projectMenuPos),
    onClick: (event) => event.stopPropagation(),
    onClickCapture: (event) => {
      if (event && event.detail > 1) {
        event.preventDefault()
        event.stopPropagation()
        c.closeProjectMenu()
      }
    },
  }, items)
}

function projectStatusDots(c, project) {
  const summary = c.projectStatus(project)
  const t = c.t
  const dots = []
  if (summary.pending.any > 0) {
    const key = summary.pending.approval > 0 ? 'statusApproval' : summary.pending.plan > 0 ? 'statusPlan' : 'statusAnswer'
    dots.push(h('span', { key: 'pending', className: 'psx-dot psx-dot-pending', title: t(key), 'aria-label': t(key) }))
  }
  if (summary.failed > 0) {
    dots.push(h('span', { key: 'failed', className: 'psx-dot psx-dot-failed', title: t('statusFailed'), 'aria-label': t('statusFailed') }))
  }
  if (summary.unread > 0) {
    dots.push(h('span', { key: 'done', className: 'psx-dot psx-dot-done', title: t('statusDone'), 'aria-label': t('statusDone') }))
  }
  if (summary.running > 0) {
    dots.push(h('span', { key: 'running', className: 'psx-spinner-sm', title: t('statusRunning'), 'aria-label': t('statusRunning') }))
  }
  return dots.length > 0 ? h('span', { className: 'psx-menu-status' }, dots) : null
}

function renderProjectListMenu(c) {
  if (!c.menuOpen) return null
  const t = c.t
  const tierOf = c.projectTierOf
  const projects = c.filteredProjects
  const rows = projects.length === 0
    ? h('div', { className: 'psx-empty' }, c.projects.length === 0 ? t('switcherEmpty') : t('noMatchingProjects'))
    : projects.map((project) => {
        const tier = tierOf(project)
        const favorite = c.favoriteSet.has(project.key)
        const draggable = c.projectDragEnabled && (tier === 'favorites' || tier === 'ordinary')
        const dragging = Boolean(c.drag && c.drag.kind === 'project' && c.drag.id === project.key)
        const dropping = c.drag && c.drag.kind === 'project' && c.drag.target && c.drag.target.id === project.key
        return h('div', {
          key: project.key === '' ? '__ungrouped__' : project.key,
          role: 'option',
          tabIndex: 0,
          'aria-selected': project.key === c.selectedKey,
          'data-selected': project.key === c.selectedKey,
          'data-psx-drag-row': draggable ? project.key : undefined,
          'data-psx-drag-tier': draggable ? tier : undefined,
          className: cx(
            'psx-menu-row',
            dragging && 'psx-dragging',
            dropping && c.drag.target.half === 'before' && 'psx-drop-before',
            dropping && c.drag.target.half === 'after' && 'psx-drop-after',
          ),
          title: project.isUngrouped ? t('ungroupedHint') : (project.path || c.projectTitle(project)),
          onClick: () => c.switchTo(project),
          onKeyDown: (event) => c.onProjectRowKeyDown(event, project),
        },
        draggable
          ? h('span', {
              className: 'psx-grip',
              role: 'img',
              'aria-label': t('dragHandle'),
              title: t('dragHint'),
              onPointerDown: (event) => c.startDrag(event, { kind: 'project', id: project.key, tier, label: c.projectTitle(project) }),
              onClick: (event) => { event.stopPropagation(); event.preventDefault() },
              onDoubleClick: (event) => { event.stopPropagation(); event.preventDefault() },
              onContextMenu: (event) => { event.preventDefault(); event.stopPropagation() },
            }, icons.grip())
          : h('span', { className: 'psx-grip-spacer' }),
        h('span', { className: 'psx-menu-title' }, c.projectTitle(project)),
        projectStatusDots(c, project),
        h('span', { className: 'psx-menu-time' }, c.relativeTime(c.projectActivity(project))),
        (tier !== 'default' && tier !== 'ungrouped')
          ? h('button', {
              type: 'button',
              className: 'psx-icon-btn psx-star',
              'aria-pressed': favorite,
              title: favorite ? t('unfavorite') : t('favorite'),
              'aria-label': favorite ? t('unfavorite') : t('favorite'),
              onClick: (event) => {
                event.stopPropagation()
                c.toggleFavorite(project)
              },
            }, icons.star(favorite))
          : null)
      })

  const portaled = Boolean(c.portal && c.menuPos)
  return h('div', {
    ref: c.overlayRef,
    className: 'psx-menu',
    role: 'listbox',
    'aria-label': t('switcherLabel'),
    'data-psx-portal': portaled ? 'true' : undefined,
    style: portalStyle(c, c.menuPos),
  },
  h('input', {
    className: 'psx-menu-filter',
    autoFocus: true,
    value: c.filter,
    placeholder: t('switcherLabel'),
    'aria-label': t('switcherLabel'),
    onChange: (event) => c.setFilter(event.target.value),
    onKeyDown: (event) => {
      if (event.key === 'Escape') c.closeProjectList()
    },
  }),
  h('div', {
    className: 'psx-menu-list',
    ref: c.bindMenuScroll,
    'data-psx-drag-container': 'projects',
  }, rows),
  h('div', { className: 'psx-menu-sep' }),
  h('div', { className: 'psx-menu-footer' },
    h('button', {
      type: 'button',
      className: 'psx-ghost psx-menu-sort',
      title: t('sortProjectHint'),
      'aria-label': t('sortProjectHint'),
      onClick: (event) => {
        event.stopPropagation()
        c.toggleProjectSort()
      },
    }, icons.sort(), h('span', null, t('sortLabel') + ': ' + (c.projectSortMode === 'manual' ? t('sortManual') : t('sortRecent')))),
    h('button', {
      type: 'button',
      className: 'psx-ghost',
      onClick: (event) => {
        event.stopPropagation()
        c.addProject()
      },
    }, t('addProject')),
    h('button', {
      type: 'button',
      className: 'psx-ghost',
      disabled: c.projects.length === 0,
      onClick: (event) => {
        event.stopPropagation()
        c.openAssignment()
      },
    }, t('scopeTitle') + '…')))
}

module.exports = { renderHeader, renderProjectMenu, renderProjectListMenu, portalStyle }
