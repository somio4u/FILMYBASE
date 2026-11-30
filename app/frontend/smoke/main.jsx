import React from 'react'
import { createRoot } from 'react-dom/client'
import { PreparationPanel } from '../src/ProductionStudio.jsx'

// Mock backend: a legacy project (assumed approval) that is walked through confirm -> failed prepare -> retry -> prepared
let state = 'legacy', prepareCalls = 0
const prod = { scenes: 0, shots: 0, screenplayVersion: null, blueprint: null }
const views = {
  legacy: { readiness: 'not_prepared', approval: { state: 'inferred' }, canPrepare: false, action: 'confirm_approval', blockedReason: 'This screenplay looks approved only because it is an older project that never recorded an approval. Confirm it to continue.', message: 'x', planning: { status: 'never' }, production: prod, job: { stale: true, message: 'An earlier Auto Production run is recorded for this project, but it no longer matches what Production holds now (0 scenes, 0 shots). Nothing from that run is showing.' } },
  approved: { readiness: 'not_prepared', approval: { state: 'recorded', approvedBy: { id: 1, name: 'Test Director' }, approvedAt: '2026-11-30T10:00:00Z' }, canPrepare: true, action: 'prepare', blockedReason: null, message: 'The screenplay is approved but has not been read into Production yet.', planning: { status: 'never' }, production: prod, job: null },
  failed: { readiness: 'not_prepared', approval: { state: 'recorded' }, canPrepare: true, action: 'retry', blockedReason: null, message: 'm', planning: { status: 'failed', message: 'db down at [link removed]' }, production: prod, job: null },
  prepared: { readiness: 'prepared', approval: { state: 'recorded' }, canPrepare: false, action: null, message: 'Production is prepared: 3 scenes.', planning: { status: 'ok' }, production: { ...prod, scenes: 3 }, job: null },
}
window.__log = []
window.fetch = async (url, opts = {}) => {
  const method = opts.method || 'GET'
  window.__log.push(`${method} ${url}`)
  await new Promise((r) => setTimeout(r, 400))
  const json = (code, body) => ({ ok: code < 400, status: code, json: async () => body })
  if (url.endsWith('/preparation')) return json(200, views[state])
  if (url.endsWith('/confirm-approval')) { state = 'approved'; return json(200, { changed: true }) }
  if (url.endsWith('/prepare')) { prepareCalls++; if (prepareCalls === 1) { state = 'failed'; return json(500, { status: 'failed', error: 'Production could not be prepared: db down at [link removed] You can try again.', message: 'Production could not be prepared: db down at [link removed] You can try again.' }) } state = 'prepared'; return json(200, { status: 'prepared', message: 'Production was prepared: 3 scenes read, screenplay version 1, draft Blueprint opened.' }) }
  return json(404, {})
}
createRoot(document.getElementById('root')).render(<PreparationPanel projectId={1} backendUrl="" onChange={() => window.__log.push('onChange')} />)
