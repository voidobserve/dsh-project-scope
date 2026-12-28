// The read-only project_scope_doctor tool. It reports bounded Host/plugin facts
// and sanitized client diagnostics; it never reads or writes user data.

import { buildDoctorReport } from './doctor.mjs'
import { isPlainObject } from './util.mjs'

export const DOCTOR_TOOL_NAME = 'project_scope_doctor'

const DESCRIPTION = [
  'Read-only health check for the dsh-project-scope plugin.',
  'Reports the plugin version, DSH runtime version and engine requirement, whether the Host bridge and this tool are registered, the age and state of the latest diagnostics snapshot posted by the plugin\'s page, sanitized local storage counts, and recent issue and event codes.',
  'The result contains no file paths, project names, session titles, or IDs.',
  'For detailed data, the user can export a backup or diagnostics from the plugin UI.',
  'This tool never modifies user data.',
].join(' ')

const PARAMETERS = {
  type: 'object',
  properties: {
    includeRecent: {
      type: 'boolean',
      description: 'Include the recent client event codes (default true). Set false to omit them.',
    },
  },
  additionalProperties: false,
}

/**
 * Validate the model arguments manually. The tool is registered as a raw
 * definition, so this is the authoritative argument check.
 * @param {unknown} args - parsed tool arguments.
 * @returns {{ includeRecent: boolean }}
 * @throws {Error} with an actionable message for the model.
 */
export function validateDoctorArgs(args) {
  if (!isPlainObject(args)) throw new Error('invalid arguments: expected an object')
  for (const key of Object.keys(args)) {
    if (key !== 'includeRecent') {
      throw new Error(`invalid arguments: unknown field "${key}"; supported fields: includeRecent`)
    }
  }
  const includeRecent = args.includeRecent
  if (includeRecent !== undefined && typeof includeRecent !== 'boolean') {
    throw new Error('invalid arguments: "includeRecent" must be a boolean')
  }
  return { includeRecent: includeRecent !== false }
}

/**
 * Build the raw ToolDefinition registered through ctx.tools. The fields match
 * the shape assertToolDefinition() in @deepseek-ai/dsh-tools checks: output is
 * an object with a supported schema and a render function, no invalid timeout,
 * and a name other than the reserved run_code.
 * @param {object} state - shared Host state (see registerHost).
 * @returns {object} raw tool definition; deliberately not imported from DSH.
 */
export function createDoctorTool(state) {
  return {
    name: DOCTOR_TOOL_NAME,
    description: DESCRIPTION,
    parameters: PARAMETERS,
    output: {
      schema: { type: 'string' },
      render: (_args, value) => [{ type: 'text', text: String(value) }],
    },
    // The report only observes Host-local plugin state, so it remains valid
    // under any execution-host selection and never targets a remote machine.
    host: 'independent',
    async execute(args) {
      const { includeRecent } = validateDoctorArgs(args)
      const report = buildDoctorReport({
        plugin: state.plugin,
        dshVersion: state.dshVersion,
        host: state.host,
        latest: state.latest,
        now: state.now(),
        includeRecent,
      })
      return JSON.stringify(report)
    },
  }
}
