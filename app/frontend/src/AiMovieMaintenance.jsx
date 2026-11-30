// Opening a Story Studio project only READS it. If scene cards or character dialogue notes are missing, this shows a clear note and a
// button; the AI is used only when the owner presses it. While it works, the note shows what is happening and for how long, and it
// keeps showing after a page reload (the server reports when the work started).
import { useEffect, useRef, useState } from 'react'

export default function AiMovieMaintenance({ projectId, backendUrl, maintenance, onProject }) {
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState(null)
  const [pressed, setPressed] = useState(null)
  const onProjectRef = useRef(onProject)
  onProjectRef.current = onProject
  const startedAt = maintenance?.workingSince ? new Date(maintenance.workingSince).getTime() : pressed
  const working = Boolean(maintenance?.workingSince) || pressed !== null

  useEffect(() => {
    if (!working) return undefined
    const tick = setInterval(() => setNow(Date.now()), 1000)
    const poll = setInterval(async () => {
      try {
        const r = await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}`)
        if (!r.ok) return
        const data = await r.json()
        onProjectRef.current(data)
        if (!data.maintenance?.workingSince && !data.maintenance?.needsPaidFill) setPressed(null)
      } catch { /* the next check tries again */ }
    }, 5000)
    return () => { clearInterval(tick); clearInterval(poll) }
  }, [working, projectId, backendUrl])

  if (!maintenance?.needsPaidFill) return null
  const parts = [maintenance.missingSceneCards && 'scene cards', maintenance.missingDialogueBriefs && 'character dialogue notes'].filter(Boolean).join(' and ')
  const seconds = startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0
  const elapsed = `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`

  async function fill() {
    setError(null)
    setPressed(Date.now())
    try {
      const r = await fetch(`${backendUrl}/api/ai-movie/projects/${projectId}/fill-missing-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
      const data = await r.json().catch(() => ({}))
      if (!r.ok) { setError(data.error || 'Could not start. Please try again.'); setPressed(null) }
      else if (data.nothingToDo) setPressed(null)
    } catch {
      setError('Could not reach the server. Please try again.')
      setPressed(null)
    }
  }

  return (
    <div className="feedback-note" role="status" data-testid="ai-movie-maintenance">
      {working ? (
        <p>Filling in the missing {parts} with the AI… working for {elapsed}. You can keep using the project; this note updates by itself.</p>
      ) : (
        <p>
          This project is missing {parts}. Nothing is written until you ask.{' '}
          <button type="button" onClick={fill}>Fill in missing details (uses AI)</button>
        </p>
      )}
      {error && <p>{error}</p>}
    </div>
  )
}
