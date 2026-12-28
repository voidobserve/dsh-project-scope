'use strict'

const UNGROUPED_KEY = ''

const PENDING_TONES = {
  approval: 'approval',
  'plan-review': 'plan',
  plan: 'plan',
  question: 'answer',
  answer: 'answer',
}

function pendingKind(kind) {
  return PENDING_TONES[kind] || 'answer'
}

function rowStatus(status) {
  if (!status) return { tone: 'idle' }
  if (status.pendingInteraction) return { tone: 'pending', kind: pendingKind(status.pendingInteraction.kind) }
  if (status.completionFailed) return { tone: 'failed' }
  if (status.running) return { tone: 'running' }
  if (status.completionUnread) return { tone: 'done' }
  return { tone: 'idle' }
}

function statusOfMap(map, id) {
  if (!map) return undefined
  if (typeof map.get === 'function') return map.get(id)
  return map[id]
}

function summarizeProjectStatus(map, sessionIds) {
  const summary = {
    running: 0,
    unread: 0,
    failed: 0,
    pending: { approval: 0, plan: 0, answer: 0, any: 0 },
  }
  if (!map) return summary
  for (const id of sessionIds || []) {
    const status = statusOfMap(map, id)
    if (!status) continue
    if (status.pendingInteraction) {
      const kind = pendingKind(status.pendingInteraction.kind)
      summary.pending[kind] += 1
      summary.pending.any += 1
    } else if (status.completionFailed) {
      summary.failed += 1
    } else if (status.running) {
      summary.running += 1
    } else if (status.completionUnread) {
      summary.unread += 1
    }
  }
  return summary
}

function projectPendingLabelKey(summary) {
  if (!summary || !summary.pending || summary.pending.any === 0) return null
  if (summary.pending.approval > 0) return 'statusApproval'
  if (summary.pending.plan > 0) return 'statusPlan'
  return 'statusAnswer'
}

module.exports = {
  UNGROUPED_KEY,
  pendingKind,
  rowStatus,
  statusOfMap,
  summarizeProjectStatus,
  projectPendingLabelKey,
}
