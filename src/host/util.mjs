// Small dependency-free helpers shared by the Host modules.

/** Whether value is a plain JSON-style object rather than an array, null, or class instance. */
export function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

/** Return a short message for a caught failure without expanding arbitrary thrown values. */
export function errorMessage(error) {
  if (error instanceof Error && typeof error.message === 'string') return error.message
  try {
    return String(error)
  } catch {
    return 'unknown error'
  }
}
