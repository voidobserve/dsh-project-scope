'use strict'

const React = require('react')
const h = React.createElement

/**
 * Wrap menu/ghost content in DSH's document portal when the host offers it.
 * The hook lives in this child component so the main Sidebar does not call a
 * conditionally available hook.
 */
function DocumentPortalLayer({ useDocumentPortal, children, onKeyDown, onKeyDownCapture }) {
  if (typeof useDocumentPortal !== 'function') return children
  const Portal = useDocumentPortal()
  if (!Portal) return children
  return h(Portal, { onKeyDown, onKeyDownCapture }, children)
}

module.exports = { DocumentPortalLayer }
