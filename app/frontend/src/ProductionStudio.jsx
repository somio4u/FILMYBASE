// The production workspaces of AI Movie, in the order the film is made:
//   Production Blueprint -> Image Studio -> Video Studio -> Audio Studio -> Timeline -> Export & Delivery
// Every one of them shows the same project header (versions, counts, approvals, running jobs, money), and every one of
// them reads the same Shot Manifest, so the numbers can never disagree between screens.

import { useCallback, useEffect, useRef, useState } from 'react'
import Blueprint from './Blueprint.jsx'
import TimelineView from './TimelineView.jsx'
import ImageStudio from './ImageStudio.jsx'
import { VideoStudio, AudioStudio } from './VideoAudioStudio.jsx'
import PipelineStage from './PipelineStage.jsx'
import ExportDelivery from './ExportDelivery.jsx'
import { useLive } from './useLive.js'
import './Production.css'

export const PRODUCTION_WORKSPACES = {
  storyboardDesigner: { title: 'Storyboard Designer', intro: 'Takes only the locked screenplay and turns it into the storyboard: every scene is divided into shots. Nothing else happens here — the pictures come next, in the Image Studio.' },
  blueprint: { title: 'Production Blueprint', intro: 'Plan everything before anything is generated: assets, shots with lengths, and every prompt. Approving it creates the Timeline.' },
  imageStudio: { title: 'Image Studio', intro: 'Characters, Environments, Properties and Shot Frames: generate, compare and approve the pictures the film is made from.' },
  videoStudio: { title: 'Video Studio', intro: 'Make video from each approved first frame, compare the takes and approve one.' },
  audioStudio: { title: 'Audio Studio', intro: 'Dialogue voices, sound effects and music, tied to the lines and shots they belong to.' },
  timeline: { title: 'Timeline', intro: 'The whole film laid out shot by shot. Approved media fills the blocks in by itself.' },
  export: { title: 'Export & Delivery', intro: 'Render the rough cut and the edit package from the timeline.' },
}
// The older screen names keep working (saved state, links): they open the new workspace that contains them.
export const LEGACY_VIEW = { shots: 'storyboardDesigner', storyboard: 'storyboardDesigner', images: 'imageStudio', video: 'videoStudio', audio: 'audioStudio', dossier: 'storyboardDesigner' }

const usd = (n) => `$${Number(n ?? 0).toFixed(2)}`

async function getJson(url) {
  try {
    const r = await fetch(url)
    return r.ok ? await r.json() : null
  } catch { return null }
}

function ProjectHeader({ projectId, backendUrl }) {
  const [manifest, setManifest] = useState(null)
  const [pipeline, setPipeline] = useState(null)
  const triedRegister = useRef(false)
  const load = useCallback(async () => {
    let [m, p] = await Promise.all([getJson(`${backendUrl}/api/production/${projectId}/manifest`), getJson(`${backendUrl}/api/production/${projectId}/pipeline`)])
    // Reading the manifest no longer records "version 1" for a project made before versions existed (a read must not write).
    // This free, no-AI step records it once, then the header is read again.
    if (m?.needs_version_registration && !triedRegister.current) {
      triedRegister.current = true
      try {
        const r = await fetch(`${backendUrl}/api/production/${projectId}/screenplay-versions/register`, { method: 'POST' })
        if (r.ok) m = (await getJson(`${backendUrl}/api/production/${projectId}/manifest`)) ?? m
      } catch { /* the header just shows no version for now */ }
    }
    if (m) setManifest(m)
    if (p) setPipeline(p)
  }, [backendUrl, projectId])
  useEffect(() => { load() }, [load])
  useLive(projectId, backendUrl, load)
  if (!manifest) return null
  const t = manifest.totals
  const spend = pipeline?.spend
  const pct = spend && spend.limitUsd > 0 ? Math.min(100, Math.round((spend.spentUsd / spend.limitUsd) * 100)) : 0
  const chip = (label, value, title, done) => <span className={`ph-chip${done ? ' done' : ''}`} title={title}><span>{label}</span> <strong>{value}</strong></span>
  return (
    <section className="ph" aria-label="Project status">
      <div className="ph-row">
        {chip('Screenplay', `v${manifest.screenplay_version ?? '—'}`, 'The approved screenplay version production is planned from')}
        {chip('Blueprint', manifest.blueprint ? `v${manifest.blueprint.version} ${manifest.blueprint.status}` : 'not started', 'The production plan', manifest.blueprint?.status === 'approved')}
        {chip('Scenes', t.scenes)}
        {chip('Shots', t.shots)}
        {chip('Characters', `${t.assets.characters} in project · ${t.approved_references.characters} approved sheets`, 'Characters in the project, and how many have an approved reference sheet', t.assets.characters > 0 && t.approved_references.characters >= t.assets.characters)}
        {chip('Environments', `${t.assets.environments} · ${t.approved_references.environments} approved`, 'Environments in the project, and approved reference sheets', t.assets.environments > 0 && t.approved_references.environments >= t.assets.environments)}
        {chip('Properties', `${t.assets.props} · ${t.approved_references.props} approved`, 'Properties in the project, and approved reference sheets', t.assets.props > 0 && t.approved_references.props >= t.assets.props)}
        {chip('First frames', `${t.first_frames_approved}/${t.shots}`, 'Shots with an approved first frame', t.shots > 0 && t.first_frames_approved >= t.shots)}
        {chip('Videos', `${t.videos_approved}/${t.shots}`, 'Shots with an approved video take', t.shots > 0 && t.videos_approved >= t.shots)}
        {chip('Voices', `${t.audio_approved}/${t.dialogue_lines}`, 'Spoken lines with an approved voice', t.dialogue_lines > 0 && t.audio_approved >= t.dialogue_lines)}
        {chip('Jobs running', t.jobs_running, 'Pictures, voices or videos being made right now')}
      </div>
      {spend && (
        <div className="ph-money">
          <span>Money: {usd(spend.spentUsd)} of {usd(spend.limitUsd)}</span>
          <span className="pipe-meter" aria-hidden="true"><span className={pct >= 90 ? 'hot' : ''} style={{ width: `${pct}%` }} /></span>
        </div>
      )}
    </section>
  )
}

// PRODUCTION PREPARATION: is the approved screenplay actually read into Production? Opening this page only LOOKS (a read-only request);
// nothing is prepared until the person presses a button. Free: no AI, no pictures, no video, no money.
export function PreparationPanel({ projectId, backendUrl, onChange }) {
  const [status, setStatus] = useState(null)
  const [busy, setBusy] = useState(null) // 'prepare' | 'confirm' while a request is running
  const [startedAt, setStartedAt] = useState(0)
  const [now, setNow] = useState(Date.now())
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState(null)
  const load = useCallback(async () => { const data = await getJson(`${backendUrl}/api/production/${projectId}/preparation`); if (data) setStatus(data) }, [backendUrl, projectId])
  useEffect(() => { load() }, [load])
  useEffect(() => { if (!busy) return undefined; const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer) }, [busy])

  async function act(kind) {
    setBusy(kind); setStartedAt(Date.now()); setNow(Date.now()); setMessage('')
    let result = ''
    try {
      const response = await fetch(`${backendUrl}/api/production/${projectId}/${kind === 'confirm' ? 'confirm-approval' : 'prepare'}`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      result = !response.ok ? (data.error || data.message || 'That did not work. Nothing was changed.') : (data.message || '')
    } catch { result = 'Could not reach the server. Nothing was changed. Please try again.' }
    await load() // the new state and its message appear together, so an old button never shows next to a new result
    setMessage(result)
    setBusy(null)
    onChange?.()
  }

  // Read-only: what re-reading the screenplay into Production would do. Writes nothing.
  async function showPreview() {
    setBusy('preview'); setStartedAt(Date.now()); setNow(Date.now())
    const data = await getJson(`${backendUrl}/api/production/${projectId}/blueprint/sync-preview`)
    setPreview(data); setBusy(null)
  }
  // Re-read the screenplay into Production. The server refuses (409) whenever it would touch work that depends on the old screenplay; there is no override.
  async function reRead() {
    setBusy('reread'); setStartedAt(Date.now()); setNow(Date.now()); setMessage('')
    let result = ''
    try {
      const response = await fetch(`${backendUrl}/api/production/${projectId}/blueprint/sync`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      result = response.ok ? (data.analyzed === false ? (data.reason || 'Nothing could be read from the screenplay.') : 'The screenplay was read into Production. Nothing that depends on older scenes was touched.') : (data.error || 'Nothing was changed.')
      if (data.preview) setPreview(data.preview)
    } catch { result = 'Could not reach the server. Nothing was changed. Please try again.' }
    await load()
    setMessage(result); setBusy(null); onChange?.()
  }

  if (!status) return null
  const quiet = status.readiness === 'prepared' && !status.job?.stale
  if (quiet && !message) return null
  const failed = status.planning?.status === 'failed'
  const seconds = busy ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0
  return (
    <section className="dossier-card" style={{ margin: '12px 0' }} aria-label="Production preparation">
      <strong>Production preparation</strong>
      <p className="dossier-fine-print">Screenplay approval: <strong>{status.approval?.label ?? status.approval?.state}</strong></p>
      <p className={failed ? 'dossier-error' : 'dossier-message'}>{failed ? `Last attempt failed: ${status.planning.message || 'unknown reason'}` : status.blockedReason || status.message}</p>
      {status.conflict && <p className="dossier-fine-print">Production holds {status.conflict.existing} scene(s); the screenplay has {status.conflict.expected}. Changed: {status.conflict.changed} · missing from Production: {status.conflict.missing} · only in Production: {status.conflict.extra}. Nothing was changed.</p>}
      {busy && <p className="floating-agent-stage-line" role="status"><span className="floating-agent-spinner" aria-hidden="true" /><span>{busy === 'confirm' ? 'Recording your approval' : busy === 'preview' ? 'Checking what a re-read would change' : 'Reading the screenplay into Production'}… {seconds}s</span></p>}
      <div className="pipe-toolbar">
        {status.action === 'confirm_approval' && <button type="button" className="choose-button" onClick={() => act('confirm')} disabled={Boolean(busy)}>Confirm this screenplay is approved</button>}
        {status.action === 'review_conflict' && <button type="button" className="choose-button" onClick={showPreview} disabled={Boolean(busy)}>See what a re-read would change</button>}
      {status.action === 'review_conflict' && <button type="button" className="choose-button" onClick={reRead} disabled={Boolean(busy)}>Re-read the screenplay (safe cases only)</button>}
      {(status.action === 'prepare' || status.action === 'retry') && <button type="button" className="choose-button" onClick={() => act('prepare')} disabled={Boolean(busy)}>{status.action === 'retry' ? 'Try again: prepare production' : 'Prepare production'}</button>}
      </div>
      {status.action === 'prepare' || status.action === 'retry' ? <p className="dossier-fine-print">Free and safe to repeat: it reads the approved screenplay into Production. It makes no pictures, voices or video, and uses no money.</p> : null}
      {preview && (
        <div className="dossier-fine-print" role="region" aria-label="What a re-read would change">
          <p><strong>{preview.classification === 'conflict' ? 'A re-read is NOT safe: it would touch work that depends on the old screenplay.' : 'A re-read would be safe.'}</strong> Scenes: {preview.counts?.unchanged ?? 0} unchanged · {preview.counts?.rewritten ?? 0} changed · {preview.counts?.new ?? 0} new · {preview.counts?.removed ?? 0} gone from the screenplay.</p>
          {(preview.positionalConflicts ?? []).length > 0 && <p>A different scene now sits where an existing scene was: {(preview.positionalConflicts).map((c) => c.sceneCode).join(', ')}.</p>}
          {(preview.protectedScenes ?? []).map((s) => (
            <p key={s.sceneCode}>{s.sceneCode} (scene {s.sceneNumber}): {s.shots} shot(s) ({s.approvedShots} approved), {s.voiceGenerations} voice(s) ({s.approvedVoiceGenerations} approved), {s.prompts} prompt(s), {s.dialogueLinesToDelete} dialogue line(s) would be removed.</p>
          ))}
          {preview.classification === 'conflict' && <p>Nothing is changed. Updating changed scenes that already have shots, voices or prompts will be possible once scenes keep a permanent identity; until then they are left exactly as they are.</p>}
        </div>
      )}
      {message && <p className="dossier-message" role="status">{message}</p>}
      {status.job?.stale && <p className="dossier-fine-print">Note: {status.job.message}</p>}
    </section>
  )
}

// STORYBOARD DESIGNER: the one place shots are made. Adu never cuts shots by himself; he does it only when this button is
// pressed (Cinematic Director directions first, then every scene is cut), and then waits for the director's approval.
function CreateShotDivision({ projectId, backendUrl }) {
  const [job, setJob] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const loadJob = useCallback(async () => {
    const data = await getJson(`${backendUrl}/api/ai-movie/projects/${projectId}/auto-production`)
    setJob(data?.job ?? null)
    return data?.job ?? null
  }, [backendUrl, projectId])
  useEffect(() => { loadJob() }, [loadJob])
  const running = job?.status === 'running'
  useEffect(() => {
    if (!running && !busy) return undefined
    const timer = setInterval(async () => {
      const next = await loadJob()
      if (next && next.status !== 'running') setBusy(false)
    }, 4000)
    return () => clearInterval(timer)
  }, [running, busy, loadJob])

  async function create() {
    setBusy(true)
    setError('')
    try {
      const response = await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/storyboard/create-shots`, { method: 'POST' })
      const data = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(data.error || 'Could not start.')
      if (!data.started) setError('Adu is already working on this project — wait a moment.')
    } catch (e) {
      setError(e.message)
      setBusy(false)
      return
    }
    await loadJob()
  }

  const [cancelling, setCancelling] = useState(false)
  async function cancel() {
    setCancelling(true)
    try { await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/auto-production/cancel`, { method: 'POST' }) } catch { /* the status below keeps polling */ }
  }
  useEffect(() => { if (!running) setCancelling(false) }, [running])

  const working = running || busy
  return (
    <section className="dossier-card" style={{ margin: '12px 0' }}>
      <div className="pipe-toolbar">
        <button type="button" className="choose-button" onClick={create} disabled={working}>
          {working ? 'Adu is creating the shot division…' : '🎬 Create shot division from screenplay'}
        </button>
        {working && <button type="button" className="cancel-button" onClick={cancel} disabled={cancelling}>{cancelling ? 'Cancelling… (finishing the current step)' : '✖ Cancel'}</button>}
      </div>
      <p className="dossier-fine-print">Adu reads the locked screenplay and cuts every scene into shots. Scenes that already have shots are left as they are. Nothing is approved for you — check the shots below (add, remove, combine or edit) and approve each scene; approved scenes then appear in the Image Studio.</p>
      {working && job?.phase === 'shots' && <p className="floating-agent-stage-line"><span className="floating-agent-spinner" aria-hidden="true" /><span>Step {job.step ?? 1} of {job.steps ?? 4}: {job.label}{job.detail ? ` (${job.detail})` : ''}</span></p>}
      {error && <p className="dossier-error">{error}</p>}
      {!working && job?.phase === 'shots' && (job.status === 'failed' || job.status === 'needs_attention') && <p className="dossier-error">{job.message}</p>}
      {!working && job?.phase === 'shots' && job.status === 'waiting_for_you' && <p className="dossier-message">{job.message}</p>}
      {!working && job?.phase === 'shots' && job.status === 'cancelled' && <p className="dossier-message">⏹ {job.message}</p>}
    </section>
  )
}

export default function ProductionStudio({ workspace, projectId, backendUrl, onNavigate }) {
  const [refresh, setRefresh] = useState(0)
  if (!projectId) return <p className="dossier-note">Open or create an AI Movie project first.</p>
  const info = PRODUCTION_WORKSPACES[workspace]
  return (
    <div className="dossier ps" key={`${workspace}-${projectId}`}>
      <header className="dossier-header"><div><h2>{info.title}</h2><p className="dossier-fine-print">{info.intro}</p></div></header>
      <ProjectHeader key={`header-${refresh}`} projectId={projectId} backendUrl={backendUrl} />
      <PreparationPanel projectId={projectId} backendUrl={backendUrl} onChange={() => setRefresh((n) => n + 1)} />
      {workspace === 'storyboardDesigner' && (
        <>
          <CreateShotDivision projectId={projectId} backendUrl={backendUrl} />
          <PipelineStage stage="shots" projectId={projectId} backendUrl={backendUrl} />
        </>
      )}
      {workspace === 'blueprint' && <Blueprint projectId={projectId} backendUrl={backendUrl} onNavigate={onNavigate} />}
      {workspace === 'timeline' && <TimelineView projectId={projectId} backendUrl={backendUrl} onNavigate={onNavigate} />}
      {workspace === 'imageStudio' && <ImageStudio projectId={projectId} backendUrl={backendUrl} />}
      {workspace === 'videoStudio' && <VideoStudio projectId={projectId} backendUrl={backendUrl} onNavigate={onNavigate} />}
      {workspace === 'audioStudio' && <AudioStudio projectId={projectId} backendUrl={backendUrl} />}
      {workspace === 'export' && (
        <>
          <ExportDelivery projectId={projectId} backendUrl={backendUrl} onNavigate={onNavigate} />
          <details className="ps-classic">
            <summary>Classic scene-by-scene export (older tool, kept as it was)</summary>
            <PipelineStage stage="export" projectId={projectId} backendUrl={backendUrl} />
          </details>
        </>
      )}
    </div>
  )
}
