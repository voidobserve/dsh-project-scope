'use strict'

const React = require('react')
const h = React.createElement
const icons = require('./icons.js')

function backButton(c) {
  return h('button', {
    type: 'button',
    className: 'psx-icon-btn',
    title: c.t('scopeBack'),
    'aria-label': c.t('scopeBack'),
    onClick: c.closeEditor,
  }, icons.back())
}

function section(title, children, key) {
  return h('section', { key, className: 'psx-diag-section' },
    h('h3', { className: 'psx-diag-section-title' }, title),
    children)
}

function renderEvents(c) {
  const t = c.t
  const events = c.diag.events.slice(-8)
  if (events.length === 0) return h('div', { className: 'psx-diag-muted' }, t('diagNoEvents'))
  return h('div', { className: 'psx-diag-events' }, events.map((event, index) => h('div', {
    key: index + ':' + event.t + ':' + event.code,
    className: 'psx-diag-event',
    'data-level': event.level,
  },
  h('span', { className: 'psx-diag-event-time' }, String(event.t).slice(11, 19)),
  h('span', { className: 'psx-diag-event-level' }, event.level),
  h('span', { className: 'psx-diag-event-code' }, event.code))))
}

function renderDiagnostics(c) {
  const t = c.t
  const report = c.diag.report
  const counts = c.diag.counts
  const dsh = report.dsh && report.dsh.version
  const rows = [
    ['diagFavorites', counts.favorites],
    ['diagRules', counts.rules],
    ['diagTitles', counts.titles],
    ['diagSessionRules', counts.sessionRules],
    ['diagProjectOrder', counts.projectOrder],
    ['diagSessionOrders', counts.sessionOrders],
  ]
  const versionLine = [
    h('span', { key: 'plugin-label', className: 'psx-diag-key' }, t('diagPlugin')),
    h('span', { key: 'plugin-value', className: 'psx-diag-value' }, report.plugin.version),
    h('span', { key: 'dsh-label', className: 'psx-diag-key' }, t('diagDsh')),
    h('span', { key: 'dsh-value', className: 'psx-diag-value' }, dsh || t('diagUnknown')),
    h('span', { key: 'range-label', className: 'psx-diag-key' }, t('diagRange')),
    h('span', { key: 'range-value', className: 'psx-diag-value' }, report.dsh.enginesDsh || t('diagUnknown')),
  ]

  return h('div', { className: 'psx-editor psx-diag' },
    h('div', { className: 'psx-editor-head' },
      backButton(c),
      h('span', { className: 'psx-editor-title' }, t('diagnosticsTitle'))),
    h('div', {
      className: 'psx-list psx-panel-list psx-diag-scroll',
      ref: c.bindMenuScroll,
    },
    section(t('diagStatus'), [
      h('div', { key: 'status', className: 'psx-diag-status', 'data-healthy': c.diag.healthy ? 'true' : 'false' },
        h('span', { className: 'psx-dot ' + (c.diag.healthy ? 'psx-dot-done' : 'psx-dot-pending') }),
        h('span', null, c.diag.healthy ? t('diagReady') : t('diagDegraded'))),
      h('div', { key: 'versions', className: 'psx-diag-versions' }, versionLine),
    ], 'status'),
    section(t('diagCounts'), [
      h('div', { key: 'counts', className: 'psx-diag-counts' }, rows.map(([key, value]) => h('div', {
        key,
        className: 'psx-diag-count',
      }, h('span', { className: 'psx-diag-count-value' }, String(value)), h('span', { className: 'psx-diag-count-label' }, t(key))))),
      c.diag.storageIssues > 0
        ? h('p', { key: 'recovery', className: 'psx-diag-warning' }, t('diagRecovery'))
        : null,
    ], 'counts'),
    section(t('diagStorage'), [
      h('p', { key: 'explain', className: 'psx-diag-copy' }, t('diagStorageExplain')),
      h('p', { key: 'fill', className: 'psx-diag-muted' }, t('fillData')),
    ], 'storage'),
    section(t('diagRecent'), renderEvents(c), 'recent'),
    h('div', { className: 'psx-diag-actions' },
      h('button', { type: 'button', className: 'psx-btn psx-btn-primary', onClick: c.copyDiagnostics }, t('diagCopy')),
      h('button', { type: 'button', className: 'psx-btn', onClick: c.downloadDiagnostics }, t('diagDownload')),
      h('button', { type: 'button', className: 'psx-btn', onClick: c.exportBackup }, t('exportBackup')),
      h('button', { type: 'button', className: 'psx-btn', onClick: c.triggerImport }, t('importBackup')),
      h('input', {
        ref: c.importInputRef,
        type: 'file',
        accept: 'application/json,.json',
        style: { display: 'none' },
        onChange: c.onImportFile,
      }),
      h('button', { type: 'button', className: 'psx-btn', onClick: c.resetSorts }, t('resetSorts')),
      h('button', { type: 'button', className: 'psx-btn psx-danger', onClick: c.resetAll }, t('resetAll'))),
    h('p', { className: 'psx-diag-footnote' }, t('diagStorageExplain')))
  )
}

module.exports = { renderDiagnostics }
