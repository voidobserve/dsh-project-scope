'use strict'

function cx() {
  const parts = []
  for (let index = 0; index < arguments.length; index += 1) {
    const value = arguments[index]
    if (value) parts.push(value)
  }
  return parts.join(' ')
}

function stop(event) {
  if (!event) return
  if (typeof event.stopPropagation === 'function') event.stopPropagation()
  if (typeof event.preventDefault === 'function') event.preventDefault()
}

function blurActive() {
  try {
    if (typeof document !== 'undefined' && document.activeElement && typeof document.activeElement.blur === 'function') {
      document.activeElement.blur()
    }
  } catch {
    // Losing focus is a nicety, not a requirement.
  }
}

module.exports = { cx, stop, blurActive }
