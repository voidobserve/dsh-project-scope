'use strict'

const { DSH_RANGE } = require('./version.js')

// The published range is fixed to one DSH minor line. Keeping the check in one
// place lets the doctor report the same verdict as the manifest.
const SUPPORTED_MAJOR = 0
const SUPPORTED_MINOR = 4

/**
 * Whether a DSH version is inside the currently supported minor line.
 * @param {unknown} version
 * @returns {boolean|null} null when the version cannot be parsed.
 */
function isSupportedDshVersion(version) {
  if (typeof version !== 'string') return null
  const match = /^(\d+)\.(\d+)\./.exec(version.trim())
  if (match === null) return null
  return Number(match[1]) === SUPPORTED_MAJOR && Number(match[2]) === SUPPORTED_MINOR
}

module.exports = {
  DSH_RANGE,
  SUPPORTED_MAJOR,
  SUPPORTED_MINOR,
  isSupportedDshVersion,
}
