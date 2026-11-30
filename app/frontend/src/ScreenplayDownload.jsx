// "Download the finished screenplay" as an explicit button press. Translating a screenplay uses the AI, so the page asks for the file
// with a POST (a plain link can no longer start it). While it works the button shows what is happening and for how long.
import { useEffect, useRef, useState } from 'react'

export default function ScreenplayDownload({ backendUrl, runId, format, language, label, className }) {
  const [startedAt, setStartedAt] = useState(null)
  const [now, setNow] = useState(Date.now())
  const [error, setError] = useState(null)
  const busy = useRef(false)

  useEffect(() => {
    if (!startedAt) return undefined
    const tick = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(tick)
  }, [startedAt])

  async function download() {
    if (busy.current) return
    busy.current = true
    setError(null)
    setStartedAt(Date.now())
    setNow(Date.now())
    try {
      const response = await fetch(`${backendUrl}/api/auto-pipeline/${runId}/screenplay-${format}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lang: language }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        setError(data.error || 'The download could not be prepared. Please try again.')
        return
      }
      const blob = await response.blob()
      const disposition = response.headers.get('Content-Disposition') || ''
      const name = /filename="?([^";]+)"?/i.exec(disposition)?.[1] || `screenplay.${format}`
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } catch {
      setError('Could not reach the server. Please try again.')
    } finally {
      busy.current = false
      setStartedAt(null)
    }
  }

  const seconds = startedAt ? Math.max(0, Math.round((now - startedAt) / 1000)) : 0
  return (
    <>
      <button type="button" className={className} onClick={download} disabled={startedAt !== null}>
        {startedAt !== null ? `Preparing your download… ${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s` : label}
      </button>
      {startedAt !== null && <p className="feedback-note" role="status">Writing the file{language !== 'or' ? ' (translating scenes into the chosen language can take a minute or more)' : ''}. Keep this open until it downloads.</p>}
      {error && <p className="feedback-note">{error}</p>}
    </>
  )
}
