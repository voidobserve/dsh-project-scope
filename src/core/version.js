'use strict'

// The client cannot read package.json at runtime; check-release keeps this in sync.
const VERSION = '0.8.1'
const PACKAGE_NAME = 'dsh-project-scope'
const DSH_RANGE = '^0.4.0-rc.1'
const BACKUP_SCHEMA = 'dsh-project-scope/backup@1'
const DIAGNOSTICS_SCHEMA = 'dsh-project-scope/diagnostics@1'
const BRIDGE_CHANNEL = '/project-scope'
const BRIDGE_INFO_ENDPOINT = 'info'
const BRIDGE_SNAPSHOT_ENDPOINT = 'snapshot'

module.exports = {
  VERSION,
  PACKAGE_NAME,
  DSH_RANGE,
  BACKUP_SCHEMA,
  DIAGNOSTICS_SCHEMA,
  BRIDGE_CHANNEL,
  BRIDGE_INFO_ENDPOINT,
  BRIDGE_SNAPSHOT_ENDPOINT,
}
