// Draft Dashboard: every draft of a project (and alternatives), their lineage, status and where each one stopped.
// Opening a project shows this first; "Continue" resumes the draft at its saved stage. Making a new draft COPIES the chosen one —
// the original (and any pictures, voices, video or timeline made for it) is never changed.

import { Component, useCallback, useEffect, useRef, useState } from 'react'
import './Drafts.css'

async function call(url, method = 'GET', body) {
  try {
    const r = await fetch(url, { method, headers: body === undefined ? undefined : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) }
  } catch {
    return { ok: false, status: 0, data: { error: 'Could not reach the server.' } }
  }
}

export const OPEN_LAST_KEY = 'filmmaking-app:openLastDraft'
const STAGE_LABEL = { idea: 'Idea', synopsis: 'Synopsis', characters: 'Characters', characterArc: 'Character arc', structure: 'Structure', threeAct: 'Three-act structure', bitsheet: 'Beat sheet', plot: 'Plot', story: 'Story', screenplay: 'Screenplay' }
const MAKING_LABEL = { analyzing: 'Designing the story…', awaiting_synopsis_approval: 'Story ready — needs your approval', synopsis_approved: 'Writing…', rewriting: 'Writing the script…', failed: 'Stopped — can be retried' }
const STATUS_LABEL = { working: 'Working', pending_approval: 'Waiting for approval', approved: 'Approved', locked: 'Locked', archived: 'Archived' }
// anything the server sends is shown as plain text (an object where text was expected would crash the whole screen)
const txt = (v) => (typeof v === 'string' ? v : v === null || v === undefined ? '' : typeof v === 'number' ? String(v) : (() => { try { return JSON.stringify(v) } catch { return '' } })())

// one draft that cannot be drawn must not hide the others: it shows the reason and a way to open it
class CardBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null } }
  static getDerivedStateFromError(error) { return { error } }
  componentDidCatch(error) { try { console.error('A draft card crashed:', error) } catch { /* ignore */ } }
  render() {
    if (!this.state.error) return this.props.children
    return <li className="dd-card"><p className="dd-error" role="alert">This draft could not be shown here ({String(this.state.error?.message ?? this.state.error).slice(0, 160)}).</p><div className="dd-actions"><button type="button" className="dd-btn primary" onClick={() => this.props.onOpen?.()}>Continue Draft</button></div></li>
  }
}
const when = (v) => (v ? new Date(v).toLocaleString() : '—')

function Compare({ a, b, backendUrl, onClose }) {
  const [data, setData] = useState(null)
  const [show, setShow] = useState('changes')
  useEffect(() => { call(`${backendUrl}/api/drafts/compare?a=${a.id}&b=${b.id}`).then((r) => setData(r.ok ? r.data : { error: r.data.error })) }, [a.id, b.id, backendUrl])
  if (!data) return <p className="dd-note">Comparing…</p>
  if (data.error) return <p className="dd-error" role="alert">{data.error}</p>
  const rows = data.rows.filter((r) => (show === 'all' ? true : r.status !== 'preserved'))
  return (
    <section className="dd-compare" aria-label="Draft comparison">
      <header><h3>{a.title} → {b.title}</h3><button type="button" className="dd-btn" onClick={onClose}>Close</button></header>
      <p className="dd-counts">
        <span className="chip preserved">{data.counts.preserved} preserved</span> <span className="chip modified">{data.counts.modified} modified</span>{' '}
        <span className="chip added">{data.counts.added} added</span> <span className="chip removed">{data.counts.removed} removed</span>
        <label className="dd-inline"><input type="checkbox" checked={show === 'all'} onChange={(e) => setShow(e.target.checked ? 'all' : 'changes')} /> show preserved too</label>
      </p>
      {rows.length === 0 && <p className="dd-note">These two drafts have identical content.</p>}
      <ul className="dd-diff">
        {rows.map((r) => (
          <li key={`${r.section}:${r.key}`} className={`dd-row ${r.status}`}>
            <strong>{r.label}</strong> <span className={`chip ${r.status}`}>{r.status}</span>
            {(r.before || r.after) && (
              <div className="dd-sides">
                <div><h5>{a.title}</h5><pre>{r.before ?? '—'}</pre></div>
                <div><h5>{b.title}</h5><pre>{r.after ?? '—'}</pre></div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}

export default function DraftDashboard({ module, projectRef, backendUrl, onContinue, onClose, onChanged, onReviewRequest, onOpenDirect }) {
  const api = `${backendUrl}/api/drafts`
  const [dash, setDash] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState('')
  const [picked, setPicked] = useState([])
  const [compare, setCompare] = useState(null)
  const fileRef = useRef(null)
  const uploadFor = useRef(null)
  const [note, setNote] = useState('')
  const lock = useRef(false) // a double-click must not run an action twice
  const [openLast, setOpenLast] = useState(() => { try { return localStorage.getItem(OPEN_LAST_KEY) === '1' } catch { return false } })

  const load = useCallback(async () => {
    let r = await call(`${api}?module=${module}&projectRef=${projectRef}`)
    // Opening the dashboard only READS. A project with no Draft 1 record yet is reported as needsSetup; recording it is this explicit free step.
    if (r.ok && r.data?.needsSetup) {
      const made = await call(`${api}/ensure`, 'POST', { module, projectRef })
      if (made.ok) r = await call(`${api}?module=${module}&projectRef=${projectRef}`)
    }
    if (r.ok) setDash(r.data)
    else setError(r.data.error ?? (r.status ? `The server did not answer the drafts request properly (status ${r.status}). The backend may still be updating — try again in a minute.` : 'Could not reach the server.'))
  }, [api, module, projectRef])
  useEffect(() => { load() }, [load])

  async function act(label, fn, after) {
    if (busy || lock.current) return
    lock.current = true
    setBusy(label); setError(null)
    const r = await fn()
    lock.current = false
    setBusy('')
    if (!r.ok) { setError(r.data.error ?? 'That did not work.'); return }
    await load(); onChanged?.()
    after?.(r.data)
  }
  const branch = (d, kind) => {
    const name = window.prompt(kind === 'alternative' ? 'Name this alternative (for example "Villain survives"):' : `Name the new draft (optional). It will be a copy of ${d.title}; ${d.title} stays exactly as it is.`, '')
    if (name === null) return
    act('branch', () => call(`${api}/${d.id}/branch`, 'POST', { kind, label: name.trim() || null }))
  }
  // bring this draft's project over to the other side of the app: a separate copy (AI Movie -> Movie, Movie -> AI Movie); this one stays as it is
  const [link, setLink] = useState(null) // { linked, other: { module, projectRef, title } }
  const loadLink = useCallback(async () => { const r = await call(`${backendUrl}/api/projects/link?module=${module}&projectRef=${projectRef}`); if (r.ok) setLink(r.data) }, [backendUrl, module, projectRef])
  useEffect(() => { loadLink() }, [loadLink])
  const convertDraft = (d) => {
    const toMovie = module === 'ai_movie'
    if (!window.confirm(toMovie
      ? `Make a MOVIE (Story & Screenplay) project from “${d.title}”?\n\nIts written scenes become the Movie's screenplay, word for word. This AI Movie stays exactly as it is.`
      : `Make an AI MOVIE project from “${d.title}”?\n\nIts written scenes become the AI Movie's screenplay, word for word. This Movie stays exactly as it is.`)) return
    // some projects are meant to live on one side only: linking is the owner's choice, project by project
    const link = window.confirm(`Keep the two LINKED?\n\nOK = linked: when you change the screenplay or dialogue on one side, the same change is made on the other (both ways).\nCancel = just a separate copy; the two will not follow each other.`)
    setNote('')
    act('convert', () => call(`${backendUrl}/api/projects/convert`, 'POST', { from: module, projectRef: d.projectRef, link }), (out) => { loadLink(); setNote(`✓ Done: “${out.title}” is now in the ${out.module === 'film' ? 'Movie (Story & Screenplay)' : 'AI Movie'} list${out.scenes ? ` with ${out.scenes} written scene${out.scenes === 1 ? '' : 's'}` : ''}${out.scenesLeftOut ? ` (${out.scenesLeftOut} scene${out.scenesLeftOut === 1 ? '' : 's'} not written yet stayed behind)` : ''}. ${out.linked ? 'The two are linked: changes to the screenplay go both ways within a few seconds.' : 'It is a separate copy.'} Open it from All projects.`) })
  }
  // a new draft from the owner's own final screenplay file: the chosen draft is copied (story, synopsis, characters, beat sheet stay), the screenplay is the uploaded one
  const chooseScreenplay = (d) => { uploadFor.current = d; setError(null); setNote(''); fileRef.current?.click() }
  // the reading takes a while (a PDF is read page by page): it runs on the server, and this follows it — what it is doing now, how long it has run; it also shows again after a reload
  const [fsJob, setFsJob] = useState(null) // { draftId, job }
  const [, setClock] = useState(0)
  const watching = fsJob?.job?.status === 'running'
  useEffect(() => {
    if (!dash || fsJob) return
    ;(async () => { for (const d of dash.drafts ?? []) { const r = await call(`${api}/${d.id}/from-screenplay/current`); if (r.ok && r.data.job?.status === 'running') { setFsJob({ draftId: d.id, job: r.data.job }); return } } })()
  }, [dash]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!watching) return undefined
    const poll = setInterval(async () => {
      const r = await call(`${api}/${fsJob.draftId}/from-screenplay/current`)
      if (!r.ok || !r.data.job) return
      setFsJob({ draftId: fsJob.draftId, job: r.data.job })
      if (r.data.job.status === 'done') { const x = r.data.job.result; setNote(`Done: the new draft “${x.title}” was made from “${r.data.job.filename}” — ${x.scenes} scenes placed in ${x.beats} beats, ${x.dialogueLines} dialogue lines. The story, synopsis, characters and beat sheet are the same as in the draft it was copied from.${(r.data.job.warnings ?? []).length ? ` Check: ${r.data.job.warnings.slice(0, 2).join(' · ')}` : ''}`); await load(); onChanged?.() }
      if (r.data.job.status === 'error') setError(r.data.job.error ?? 'The screenplay could not be made into a draft.')
    }, 2500)
    const tick = setInterval(() => setClock((n) => n + 1), 1000)
    return () => { clearInterval(poll); clearInterval(tick) }
  }, [watching, fsJob?.draftId]) // eslint-disable-line react-hooks/exhaustive-deps
  async function uploadScreenplay(file) {
    const d = uploadFor.current
    if (fileRef.current) fileRef.current.value = ''
    if (!file || !d || busy || lock.current || watching) return
    const name = window.prompt(`Name the new draft (optional). It is a copy of ${txt(d.title)} with YOUR screenplay "${file.name}" in it; ${txt(d.title)} and every other draft stay exactly as they are.`, '')
    if (name === null) return
    lock.current = true; setBusy('upload'); setError(null); setNote('')
    try {
      const form = new FormData(); form.append('file', file); form.append('label', name.trim())
      const r = await fetch(`${api}/${d.id}/from-screenplay`, { method: 'POST', body: form })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) setError(data.error ?? 'The screenplay could not be made into a draft.')
      else setFsJob({ draftId: d.id, job: data })
    } catch { setError('Could not reach the server.') }
    lock.current = false; setBusy('')
  }
  const togglePick = (id) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id].slice(-2)))
  const byId = new Map((dash?.drafts ?? []).map((d) => [d.id, d]))
  const visible = (dash?.drafts ?? []).filter((d) => d.status !== 'archived')
  const archived = (dash?.drafts ?? []).filter((d) => d.status === 'archived')

  if (!dash) {
    return (
      <div className="dd-overlay">
        <div className="dd">
          {error ? <p className="dd-error" role="alert">{error}</p> : <p className="dd-note">Loading drafts…</p>}
          <div className="dd-actions">
            {error && <button type="button" className="dd-btn primary" onClick={() => onOpenDirect?.({ module, projectRef })}>Open the project anyway (without drafts)</button>}
            {error && <button type="button" className="dd-btn" onClick={load}>Try again</button>}
            <button type="button" className="dd-btn" onClick={onClose}>Close</button>
          </div>
        </div>
      </div>
    )
  }

  const cleanup = async () => {
    const preview = await call(`${api}/cleanup-duplicates`, 'POST', { module, projectRef, dryRun: true, keep: 'none' })
    if (!preview.ok) { setError(preview.data?.error ?? 'Could not check for duplicates.'); return }
    const names = (preview.data.removed ?? []).map((x) => x.title ?? 'a draft being made').join(', ')
    if (!window.confirm(`Delete these unfinished duplicate copies: ${names || 'none'}?\n\nYour original draft and any draft you made yourself are kept.`)) return
    await act('cleanup', () => call(`${api}/cleanup-duplicates`, 'POST', { module, projectRef, keep: 'none' }))
  }

  const Card = ({ d }) => {
    const parent = d.parentDraftId ? byId.get(d.parentDraftId) : null
    return (
      <li className={`dd-card${d.id === dash.activeDraftId ? ' last' : ''}${d.kind === 'alternative' ? ' alt' : ''}`} data-draft-id={d.id}>
        <header>
          <label className="dd-pick"><input type="checkbox" checked={picked.includes(d.id)} onChange={() => togglePick(d.id)} aria-label={`Select ${d.title} to compare`} /></label>
          <h3>{txt(d.title)}{d.kind === 'alternative' ? ' (alternative)' : ''}</h3>
          <span className={`chip status-${txt(d.status)}`}>{STATUS_LABEL[d.status] ?? txt(d.status)}</span>
          {d.id === dash.activeDraftId && <span className="chip last">last used</span>}
        </header>
        <dl>
          <div><dt>From</dt><dd>{parent ? txt(parent.title) : 'The original'}</dd></div>
          <div><dt>Stage</dt><dd>{STAGE_LABEL[d.currentStage] ?? (txt(d.currentStage) || '—')}{d.screenplayApproved ? ' · screenplay approved' : ''}</dd></div>
          <div><dt>Edited</dt><dd>{when(d.updatedAt)}</dd></div>
        </dl>
        {d.projectTitle && <p className="dd-fine">{txt(d.projectTitle)}</p>}
        {d.openRequest && <p className="dd-flag">Revision in progress: {txt(d.openRequest.status).replace(/_/g, ' ')} <button type="button" className="dd-btn" onClick={() => onReviewRequest?.(d)}>Review revision</button></p>}
        {d.note && <p className="dd-fine">{txt(d.note)}</p>}
        <div className="dd-actions">
          <button type="button" className="dd-btn primary" onClick={() => onContinue(d)}>Continue Draft</button>
          <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => branch(d, 'numbered')}>Create Draft from This</button>
          <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => branch(d, 'alternative')}>Explore Alternative</button>
          {module === 'ai_movie' && <button type="button" className="dd-btn" disabled={Boolean(busy) || watching} onClick={() => chooseScreenplay(d)}>{busy === 'upload' || watching ? 'Reading your screenplay…' : '📄 Create Draft from My Screenplay'}</button>}
          <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => convertDraft(d)}>{busy === 'convert' ? 'Bringing it over…' : module === 'ai_movie' ? '🎬 Make a Movie project from this' : '🤖 Make an AI Movie project from this'}</button>
          {d.kind === 'alternative' && <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => act('promote', () => call(`${api}/${d.id}/promote`, 'POST', {}))}>Promote to Draft</button>}
          {d.status === 'locked'
            ? <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => act('unlock', () => call(`${api}/${d.id}`, 'PATCH', { status: 'working' }))}>Unlock</button>
            : <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => act('lock', () => call(`${api}/${d.id}`, 'PATCH', { status: 'locked' }))}>Lock</button>}
          {d.status !== 'archived'
            ? <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Archive ${d.title}? It is hidden from this list but nothing is deleted.`)) act('archive', () => call(`${api}/${d.id}`, 'PATCH', { status: 'archived', confirm: true })) }}>Archive</button>
            : <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => act('unarchive', () => call(`${api}/${d.id}`, 'PATCH', { status: 'working' }))}>Restore</button>}
        </div>
      </li>
    )
  }

  return (
    <div className="dd-overlay" role="dialog" aria-modal="true" aria-label="Draft Dashboard">
      <div className="dd">
        <header className="dd-head">
          <div><h2>Drafts</h2><p className="dd-note">Each draft is its own copy: making a new one never changes an older one, or the pictures and video made for it.</p></div>
          <button type="button" className="dd-btn" onClick={onClose}>Close</button>
        </header>
        {error && <p className="dd-error" role="alert">{error}</p>}
        {link?.linked && (
          <p className="dd-flag" role="status">🔗 Linked with the {link.other.module === 'film' ? 'Movie' : 'AI Movie'} version “{link.other.title}”: changes to the screenplay and dialogue go both ways.{' '}
            <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={() => { if (window.confirm('Stop linking? Both projects stay as they are now; they just stop following each other.')) act('unlink', () => call(`${backendUrl}/api/projects/unlink`, 'POST', { module, projectRef }), () => loadLink()) }}>Unlink</button>
          </p>
        )}
        {note && <p className="dd-flag" role="status">{note}</p>}
        {watching && (
          <p className="dd-note" role="status">⏳ Reading “{txt(fsJob.job.filename)}” — {txt(fsJob.job.step)} · running {Math.max(0, Math.floor((Date.now() - fsJob.job.startedAt) / 1000))}s. A PDF is read page by page by the AI so that Hindi comes out right; a long screenplay takes several minutes. You can leave this screen — it carries on.</p>
        )}
        <input ref={fileRef} type="file" accept=".pdf,.doc,.docx,.fdx,.fountain,.txt,.md,.scrite,.xlsx" style={{ display: 'none' }} onChange={(e) => uploadScreenplay(e.target.files?.[0])} />
        {module === 'ai_movie' && <p className="dd-fine">Made your own final screenplay? Press <strong>📄 Create Draft from My Screenplay</strong> on a draft and choose your file (PDF, Word, Final Draft .fdx, Fountain or text). The new draft keeps that draft's story, synopsis, characters and beat sheet, and your screenplay becomes its screenplay.</p>}
        <label className="dd-inline"><input type="checkbox" checked={openLast} onChange={(e) => { setOpenLast(e.target.checked); try { localStorage.setItem(OPEN_LAST_KEY, e.target.checked ? '1' : '0') } catch { /* per-browser convenience */ } }} /> Open the last-used draft directly next time (the Drafts button always brings this back)</label>
        {picked.length === 2 && <p><button type="button" className="dd-btn primary" onClick={() => setCompare(picked.map((id) => byId.get(id)))}>Compare {byId.get(picked[0])?.title} with {byId.get(picked[1])?.title}</button></p>}
        {picked.length < 2 && visible.length > 1 && <p className="dd-fine">Tick two drafts to compare them.</p>}
        {compare && <Compare a={compare[0]} b={compare[1]} backendUrl={backendUrl} onClose={() => setCompare(null)} />}
        {(dash.revisions ?? []).filter((q) => q.offline).length > 0 && (
          <section className="dd-making" aria-label="Drafts being made">
            <h3>Being made <span className="dd-fine">— offline until the agent finishes writing, or press “Make it my draft now”</span></h3>
            <ul>
              {dash.revisions.filter((q) => q.offline).map((q) => (
                <li key={q.id} data-request-id={q.id}>
                  <span className="chip">{MAKING_LABEL[q.status] ?? String(q.status ?? '').replace(/_/g, ' ')}</span> “{txt(q.instruction).slice(0, 80)}”
                  <button type="button" className="dd-btn primary" onClick={() => onReviewRequest?.({ openRequest: q, id: q.parentDraftId, module, projectRef })}>Review</button>
                  <button type="button" className="dd-btn primary" disabled={Boolean(busy)} onClick={() => act('online', () => call(`${api}/requests/${q.id}/make-draft`, 'POST', {}))}>Make it my draft now</button>
                  {q.projectRef && q.status !== 'awaiting_synopsis_approval' && <button type="button" className="dd-btn" onClick={() => onContinue({ id: q.draftId, module, projectRef: q.projectRef, resumeContext: {}, currentStage: null })}>Open so far</button>}
                </li>
              ))}
            </ul>
          </section>
        )}
        {(dash.revisions ?? []).filter((q) => q.offline).length > 1 && (
          <p className="dd-flag" data-testid="dup-warning">There are {dash.revisions.filter((q) => q.offline).length} copies being made — probably duplicates. <button type="button" className="dd-btn" disabled={Boolean(busy)} onClick={cleanup}>Delete the duplicates</button></p>
        )}
        <ul className="dd-cards">{visible.map((d) => <CardBoundary key={d.id} onOpen={() => onContinue(d)}><Card d={d} /></CardBoundary>)}</ul>
        {archived.length > 0 && <details className="dd-archived"><summary>Archived ({archived.length})</summary><ul className="dd-cards">{archived.map((d) => <CardBoundary key={d.id} onOpen={() => onContinue(d)}><Card d={d} /></CardBoundary>)}</ul></details>}
      </div>
    </div>
  )
}
