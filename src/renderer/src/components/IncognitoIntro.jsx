import { useEffect, useRef, useState } from 'react'
import eyeOpen from '../assets/eye.webp'
import eyeClosed from '../assets/eye-closed.webp'
import { WRITER_CHOICES, writerMissing } from '../writers'

// Going into Incognito: in place of a plain confirm, a themed window that says what Incognito is, with the IV eye
// closing as it opens, and the prompt writer to use, picked right here (one setting, shared by both spaces).
// App.jsx shows it for the switch into Incognito only; leaving keeps the plain confirm.
//   <IncognitoIntro open onClose={() => ...} onGo={async (promptEngine) => ...} />
// onGo gets the writer picked (or null when it wasn't changed); it saves it and restarts IV Studio.
export default function IncognitoIntro({ open, onClose, onGo }) {
  const [settings, setSettings] = useState(null)
  const [status, setStatus] = useState(null)
  const [pick, setPick] = useState(null)
  const [going, setGoing] = useState(false)
  const goRef = useRef(null)

  useEffect(() => {
    if (!open) return
    setGoing(false)
    setStatus(null)
    window.ivstudio.settings.get().then((s) => (setSettings(s), setPick(s.promptEngine || 'local')), () => setSettings({}))
    window.ivstudio.prompts.status().then(setStatus, () => setStatus(null))
    setTimeout(() => goRef.current?.focus(), 0)
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e) => {
      if (e.key === 'Escape' && !going) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, going])

  if (!open) return null
  const current = settings?.promptEngine || 'local'
  const folder = (settings?.privateFolder || '').trim() || 'IV Private'
  const where = /[\\/]/.test(folder) && /^[a-z]:|^\//i.test(folder) ? folder : `output\\${folder}`

  async function go() {
    setGoing(true)
    try {
      await onGo(pick && pick !== current ? pick : null)
    } catch {
      setGoing(false)
    }
  }

  return (
    <div className="incog-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !going && onClose()}>
      <div className="incog-intro" role="dialog" aria-modal="true" aria-labelledby="incog-title" aria-describedby="incog-lead">
        <div className="incog-art" aria-hidden="true">
          <img className="incog-eye incog-eye-open" src={eyeOpen} alt="" />
          <img className="incog-eye incog-eye-closed" src={eyeClosed} alt="" />
          <span className="incog-lid" />
        </div>

        <div className="incog-body">
          <p className="mono incog-kicker">Incognito</p>
          <h2 id="incog-title">Go incognito</h2>
          <p id="incog-lead" className="incog-lead">
            A separate, private IV Studio. What you make there stays there, and nothing from your normal space shows up.
          </p>

          <ul className="incog-points">
            <li style={{ '--i': 0 }}>
              <b>Private</b>
              <span>Shots, sequences, edits, songs, voices, characters and exports made in Incognito never show in the normal app. It’s never counted in usage stats.</span>
            </li>
            <li style={{ '--i': 1 }}>
              <b>Comes along</b>
              <span>Your characters and voices. Settings and models are shared, so nothing needs setting up again.</span>
            </li>
            <li style={{ '--i': 2 }}>
              <b>Saved apart</b>
              <span>
                Renders save to <span className="mono">{where}</span> (Settings → Folders). Closing IV Studio turns Incognito off.
              </span>
            </li>
          </ul>

          <div className="incog-writer">
            <div className="incog-writer-head">
              <b>AI model for your prompts</b>
              <span className="small dim">Writes your prompts in Incognito. Shared with the normal space; change it any time in Settings → Prompt writer.</span>
            </div>
            <div className="incog-writers" role="radiogroup" aria-label="AI model for your prompts">
              {WRITER_CHOICES.map(([id, name, line, off]) => {
                const missing = settings ? writerMissing(id, settings, status) : false
                const on = pick === id
                return (
                  <button
                    key={id}
                    role="radio"
                    aria-checked={on}
                    className={`incog-writer-pick ${on ? 'on' : ''}`}
                    disabled={going || (missing && id !== current)}
                    title={missing ? `${name}: ${off.toLowerCase()} (Settings → Prompt writer)` : line}
                    onClick={() => setPick(id)}
                  >
                    <span className="incog-writer-name">{name}</span>
                    <span className="small dim">{missing ? off : line}</span>
                  </button>
                )
              })}
            </div>
          </div>

          <div className="incog-foot">
            <span className="small dim">IV Studio restarts into Incognito.</span>
            <span className="spacer" />
            <button className="btn btn-small" disabled={going} onClick={onClose}>
              Not now
            </button>
            <button ref={goRef} className="btn btn-small btn-primary incog-go" disabled={going || !settings} onClick={go}>
              {going ? 'Restarting…' : 'Go incognito'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
