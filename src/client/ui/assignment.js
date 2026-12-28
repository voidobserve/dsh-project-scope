'use strict'

const React = require('react')
const h = React.createElement
const icons = require('./icons.js')
const { normalizePath, shortPath } = require('../../core/paths.js')
const { cx } = require('./helpers.js')

function backButton(c, target) {
  return h('button', {
    type: 'button',
    className: 'psx-icon-btn',
    title: c.t('scopeBack'),
    'aria-label': c.t('scopeBack'),
    onClick: () => {
      if (target === 'close') c.setEditing(null)
      else c.setEditing({ mode: 'browse' })
    },
  }, icons.back())
}

function renderPicker(c, source, targets, title, choose) {
  const t = c.t
  return h('div', { className: 'psx-editor' },
    h('div', { className: 'psx-editor-head' },
      backButton(c, 'browse'),
      h('span', { className: 'psx-editor-title' }, title)),
    h('div', {
      className: 'psx-list psx-panel-list',
      role: 'list',
      ref: c.bindMenuScroll,
    }, targets.length === 0
      ? h('div', { className: 'psx-empty' }, t('scopeEmpty'))
      : targets.map((project) => h('button', {
          key: project.key,
          type: 'button',
          role: 'listitem',
          className: 'psx-menu-item',
          title: project.path || c.projectTitle(project),
          onClick: () => choose(project),
        },
        h('span', { className: 'psx-menu-title' }, c.projectTitle(project)),
        h('span', { className: 'psx-menu-time' }, String(project.members.length)))))
  )
}

function renderMember(c, project, member) {
  const t = c.t
  const memberKey = normalizePath(member.path).toLowerCase()
  const extraDirs = (member.directories || [])
    .filter((dir) => normalizePath(dir).toLowerCase() !== memberKey)
  return h('div', { key: member.id, className: 'psx-scope-member-wrap' },
    h('div', { className: 'psx-scope-member' },
      h('span', { className: 'psx-scope-path', title: member.path }, member.path ? shortPath(member.path) : ''),
      h('span', { className: 'psx-scope-member-actions' },
        c.canEditWorkspace(member.id)
          ? h('button', {
              type: 'button',
              className: 'psx-icon-btn',
              title: t('editProject'),
              'aria-label': t('editProject'),
              onClick: () => c.editWorkspace(member.id),
            }, icons.folder())
          : null,
        memberKey !== project.key
          ? h('button', {
              type: 'button',
              className: 'psx-ghost psx-detach',
              title: t('scopeDetach'),
              onClick: () => c.detachMember(member),
            }, t('scopeDetach'))
          : null)),
    extraDirs.map((dir) => h('div', { key: dir, className: 'psx-scope-dir', title: dir },
      h('span', { className: 'psx-scope-dir-mark' }, '−'),
      h('span', { className: 'psx-scope-path' }, shortPath(dir)))))
}

function renderProjectGroup(c, project) {
  const t = c.t
  const editing = c.renamingProject === project.key
  const mergeTargets = c.orderedProjects.filter((candidate) => !candidate.isUngrouped && candidate.key !== project.key)
  return h('div', { key: project.key, className: 'psx-scope-group' },
    editing
      ? h('div', { className: 'psx-rename' },
          h('input', {
            autoFocus: true,
            value: c.projectDraft,
            placeholder: t('scopeRename'),
            title: t('renameHint'),
            'aria-label': t('scopeRename'),
            onChange: (event) => c.setProjectDraft(event.target.value),
            onBlur: () => c.onProjectRenameBlur(project),
            onKeyDown: (event) => c.onProjectRenameKeyDown(event, project),
          }))
      : h('div', { className: 'psx-scope-head' },
          h('span', {
            className: 'psx-scope-name',
            title: (project.path || '') + ' · ' + t('scopeRenameHint'),
            onDoubleClick: () => c.startProjectRename(project),
          }, c.projectTitle(project)),
          project.members.length > 1
            ? h('span', { className: 'psx-menu-time' }, String(project.members.length))
            : null,
          h('button', {
            type: 'button',
            className: 'psx-icon-btn',
            title: t('scopeRename'),
            'aria-label': t('scopeRename'),
            onClick: () => c.startProjectRename(project),
          }, icons.edit()),
          c.canReveal && project.path
            ? h('button', {
                type: 'button',
                className: 'psx-icon-btn',
                title: t('scopeReveal'),
                'aria-label': t('scopeReveal'),
                onClick: () => c.revealPath(project.path),
              }, icons.folder())
            : null,
          c.canRemoveProject(project)
            ? h('button', {
                type: 'button',
                className: 'psx-icon-btn',
                title: t('scopeRemove'),
                'aria-label': t('scopeRemove'),
                onClick: () => c.removeProject(project),
              }, icons.trash())
            : null,
          mergeTargets.length > 0
            ? h('button', {
                type: 'button',
                className: 'psx-ghost psx-merge',
                title: t('scopeMerge'),
                onClick: () => c.setEditing({ mode: 'merge', from: project.key }),
              }, t('scopeMerge'))
            : null),
    project.members.map((member) => renderMember(c, project, member)))
}

function renderAssignment(c) {
  const t = c.t
  const editing = c.editing || { mode: 'browse' }

  if (editing.mode === 'merge') {
    const source = c.projects.find((project) => project.key === editing.from) || null
    const targets = c.orderedProjects.filter((project) => !project.isUngrouped && project.key !== editing.from)
    if (!source) {
      return h('div', { className: 'psx-editor' },
        h('div', { className: 'psx-editor-head' }, backButton(c, 'browse'),
          h('span', { className: 'psx-editor-title' }, t('scopeMergePick'))),
        h('div', { className: 'psx-empty' }, t('scopeEmpty')))
    }
    return renderPicker(c, source, targets, t('scopeMergePick'), (target) => c.mergeProjectInto(source, target))
  }

  if (editing.mode === 'session') {
    const holder = c.projects.find((project) => project.sessionIds.indexOf(editing.sessionId) !== -1) || null
    const targets = c.orderedProjects.filter((project) => !project.isUngrouped && (!holder || project.key !== holder.key))
    return renderPicker(c, holder, targets, t('scopeSessionPick'), (project) => c.assignSession(editing.sessionId, project))
  }

  const visible = c.orderedProjects.filter((project) => !project.isUngrouped)
  return h('div', { className: 'psx-editor' },
    h('div', { className: 'psx-editor-head' },
      backButton(c, 'close'),
      h('span', { className: 'psx-editor-title' }, t('scopeTitle'))),
    h('div', {
      className: 'psx-list psx-panel-list',
      role: 'list',
      ref: c.bindMenuScroll,
    }, visible.length === 0
      ? h('div', { className: 'psx-empty' }, t('scopeEmpty'))
      : visible.map((project) => renderProjectGroup(c, project))),
    h('div', { className: 'psx-footer psx-editor-footer' },
      h('button', {
        type: 'button',
        className: 'psx-ghost',
        onClick: c.resetScope,
      }, t('scopeReset'))))
}

module.exports = { renderAssignment }
