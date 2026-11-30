import React from 'react'
import { createRoot } from 'react-dom/client'
import { PreparationPanel } from '../src/ProductionStudio.jsx'
import AiMovieMaintenance from '../src/AiMovieMaintenance.jsx'

// Mock backend: a legacy project (assumed approval) that is walked through confirm -> failed prepare -> retry -> prepared
let state = 'legacy', prepareCalls = 0
const prod = { scenes: 0, shots: 0, screenplayVersion: null, blueprint: null }
const views = {
  legacy: { readiness: 'not_prepared', approval: { state: 'inferred', provenance: 'inferred', label: 'Assumed approved: an older project that never recorded an approval.' }, canPrepare: false, action: 'confirm_approval', blockedReason: 'This screenplay looks approved only because it is an older project that never recorded an approval. Confirm it to continue.', message: 'x', planning: { status: 'never' }, production: prod, job: { stale: true, message: 'An earlier Auto Production run is recorded for this project, but it no longer matches what Production holds now (0 scenes, 0 shots). Nothing from that run is showing.' } },
  approved: { readiness: 'not_prepared', approval: { state: 'recorded', provenance: 'confirmed_human', label: 'Confirmed by Test Director on 2026-11-30', approvedBy: { id: 1, name: 'Test Director' } }, canPrepare: true, action: 'prepare', blockedReason: null, message: 'The screenplay is approved but has not been read into Production yet.', planning: { status: 'never' }, production: prod, job: null },
  failed: { readiness: 'not_prepared', approval: { state: 'recorded', label: 'Confirmed by Test Director on 2026-11-30' }, canPrepare: true, action: 'retry', blockedReason: null, message: 'm', planning: { status: 'failed', message: 'db down at [link removed]' }, production: prod, job: null },
  prepared: { readiness: 'prepared', approval: { state: 'recorded', label: 'Confirmed by Test Director on 2026-11-30' }, canPrepare: false, action: null, message: 'Production is prepared: 3 scenes.', planning: { status: 'ok' }, production: { ...prod, scenes: 3 }, job: null },
}
// Scenario B (#conflict): production holds approved work that a changed screenplay would destroy; the guarded re-read refuses.
views.conflict = { readiness: 'conflict', approval: { state: 'recorded', provenance: 'agent', label: 'Approved by the Auto Screenplay Agent on behalf of Test Director on 2026-11-30' }, canPrepare: false, action: 'review_conflict', blockedReason: 'Production already holds scenes that no longer match the screenplay. Nothing was changed; this needs a person to review it.', message: 'x', planning: { status: 'needs_review' }, production: { ...prod, scenes: 3 }, job: null, conflict: { expected: 3, existing: 3, changed: 1, missing: 0, extra: 0 } }
const conflictPreview = { classification: 'conflict', safe: false, counts: { expected: 3, existing: 3, new: 0, unchanged: 2, moved: 0, rewritten: 1, removed: 0, revived: 0 }, positionalConflicts: [], protectedScenes: [{ sceneCode: 'SC001', sceneNumber: '1.1', action: 'rewrite', shots: 1, approvedShots: 1, voiceGenerations: 1, approvedVoiceGenerations: 1, prompts: 1, dialogueLinesToDelete: 1 }] }
if (location.hash === '#conflict') state = 'conflict'
// Scenarios C / D (#maintenance, #maintenance-working): the Story Studio "missing details" note. Opening only REPORTS; the AI starts on the button.
let fillStartedAt = location.hash === '#maintenance-working' ? new Date(Date.now() - 65000).toISOString() : null, fillPolls = 0
const needs = () => ({ stuckBeats: 0, missingSceneCards: true, missingDialogueBriefs: true, needsPaidFill: true, workingSince: fillStartedAt })
window.__log = []
window.fetch = async (url, opts = {}) => {
  const method = opts.method || 'GET'
  window.__log.push(`${method} ${url}`)
  await new Promise((r) => setTimeout(r, 400))
  const json = (code, body) => ({ ok: code < 400, status: code, json: async () => body })
  if (url.endsWith('/blueprint/sync-preview')) return json(200, conflictPreview)
  if (url.endsWith('/blueprint/sync')) return json(409, { code: 'sync_conflict', error: 'Production already holds work (shots, voices, prompts or media) that this change to the screenplay would remove or attach to different content. Nothing was changed.', preview: conflictPreview })
  if (url.endsWith('/fill-missing-details')) { fillStartedAt = new Date().toISOString(); return json(200, { started: ['dialogueBriefs', 'sceneCards'], nothingToDo: false }) }
  if (url.endsWith('/api/ai-movie/projects/1')) { if (fillStartedAt && ++fillPolls >= 2) return json(200, { maintenance: { stuckBeats: 0, needsPaidFill: false, workingSince: null }, backfill: {} }); return json(200, { maintenance: needs(), backfill: {} }) }
  if (url.endsWith('/preparation')) return json(200, views[state])
  if (url.endsWith('/confirm-approval')) { state = 'approved'; return json(200, { changed: true }) }
  if (url.endsWith('/prepare')) { prepareCalls++; if (prepareCalls === 1) { state = 'failed'; return json(500, { status: 'failed', error: 'Production could not be prepared: db down at [link removed] You can try again.', message: 'Production could not be prepared: db down at [link removed] You can try again.' }) } state = 'prepared'; return json(200, { status: 'prepared', message: 'Production was prepared: 3 scenes read, screenplay version 1, draft Blueprint opened.' }) }
  return json(404, {})
}
function MaintenanceDemo() {
  const [m, setM] = React.useState(needs())
  return <AiMovieMaintenance projectId={1} backendUrl="" maintenance={m} onProject={(d) => setM(d.maintenance)} />
}
createRoot(document.getElementById('root')).render(location.hash.startsWith('#maintenance') ? <MaintenanceDemo /> : <PreparationPanel projectId={1} backendUrl="" onChange={() => window.__log.push('onChange')} />)
