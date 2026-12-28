// Host side of dsh-project-scope: registers the read-only diagnostics bridge
// and the project_scope_doctor tool. The sidebar surface lives in client.js.
import { registerHost } from './src/host/index.mjs'

export function apply(ctx) {
  registerHost(ctx)
}
