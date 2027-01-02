import { useEffect, useRef, useState } from 'react'
import { StepHead } from './CreateKit'
import { FRAMINGS, GOOD_SET, SHOTS, TARGETS, VIEWS } from '../../../service/photoset'

// The photo set maker's panels in character training (photoset.js, training.js): what the set shows and lacks, the
// pictures worth another look, and the missing shots made from one photo.

const T = () => window.ivstudio.training
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// The reasons a picture was flagged, on its tile.
export function Flags({ t, id }) {
  const flags = t.report?.flags?.[id]
  if (!flags?.length) return null
  return (
    <ul className="ps-flags">
      {flags.map((f) => (
        <li key={f.id} className="mono small">
          {f.text}
        </li>
      ))}
    </ul>
  )
}

// In the set or left out, for one picture.
export function KeepToggle({ s, act, trainingId }) {
  return (
    <button className="link-btn mono" aria-pressed={!!s.out} onClick={() => act('Saving', () => T().keepStill(trainingId, s.id, !!s.out))}>
      {s.out ? 'Put back' : 'Leave out'}
    </button>
  )
}

// One row of the count: what it is, how many pictures show it, and how many a set should have.
function Shown({ label, have, want }) {
  const ok = have >= want
  return (
    <li className={`ps-shown ${ok ? 'ok' : 'short'}`}>
      <span>{label}</span>
      <span className="ps-pips" aria-hidden="true">
        {Array.from({ length: want }, (_, i) => (
          <i key={i} className={i < have ? 'on' : ''} />
        ))}
      </span>
      <span className="mono small">{ok ? `${have}, enough` : `${have} of ${want}`}</span>
    </li>
  )
}

export function SetCheck({ t, n, act, trainingId, notify }) {
  const r = t.report
  const style = t.kind === 'style'
  const tried = useRef('')
  const running = useRef(null) // the check under way: each picture it saves draws this again
  const [away, setAway] = useState(null) // how many the last check couldn't reach; null while one runs
  function measure() {
    setAway(null)
    running.current = act('Checking the pictures', () => T().checkSet(trainingId)).then((v) => setAway(v ? v.check.away.length : -1)).finally(() => (running.current = null))
  }
  // measuring is quick and free, so new pictures are measured as they arrive; one that can't be isn't tried forever
  useEffect(() => {
    const key = `${r?.kept}:${r?.unchecked}`
    if (!r?.unchecked || running.current || tried.current === key) return
    tried.current = key
    measure()
  }, [t])
  if (!r?.kept) return null
  async function look() {
    const w = await T().captionWriter().catch(() => null)
    if (!w?.vision) return notify(w?.name ? `${w.name} can’t see pictures. Choose a model that can in Settings › Prompt writer.` : 'The local writer isn’t ready. Set it up in Settings › Prompt writer.')
    await running.current
    const v = await act('Looking at the pictures', () => T().checkSet(trainingId, { look: true }))
    if (v?.check?.failed.length) notify(`${plural(v.check.failed.length, 'picture')} couldn’t be sorted: ${v.check.failed[0].error}`)
  }
  const words = r.unchecked && away === -1 ? 'Check interrupted' : r.unchecked && away == null ? 'Checking…' : r.unchecked === r.kept ? 'Not checked yet' : r.flagged ? `${plural(r.flagged, 'picture')} worth another look` : 'No copies, blur or size problems found'
  return (
    <section className="block create-step ps-check">
      <StepHead n={n} title="Check the set" sub={`${plural(r.kept, 'picture')} in the set`} />
      <p className={`small ${r.flagged ? 'pink' : r.unchecked ? 'dim' : 'cloud-ok'}`} role="status">
        {words}
        {r.flagged > 0 && '. The reason is on each one. Leave out the ones you agree with; nothing is taken out for you.'}
      </p>
      {r.unchecked > 0 && away != null && away !== 0 && (
        <div className="row-actions">
          <button className="btn btn-small" onClick={() => !running.current && measure()}>
            Check again
          </button>
          {away > 0 && <span className="small dim">{plural(away, 'picture')} couldn’t be reached. If ComfyUI is closed, start it; if the files were moved, put them back.</span>}
        </div>
      )}
      {!style && (
        <>
          <div className="ps-counts">
            <div>
              <h4 className="mono label">How much of them shows</h4>
              <ul>
                {Object.entries(TARGETS.framing).map(([id, want]) => (
                  <Shown key={id} label={FRAMINGS[id]} have={r.framing[id]} want={want} />
                ))}
              </ul>
            </div>
            <div>
              <h4 className="mono label">Which side</h4>
              <ul>
                {Object.entries(TARGETS.view).map(([id, want]) => (
                  <Shown key={id} label={VIEWS[id]} have={r.view[id]} want={want} />
                ))}
              </ul>
            </div>
          </div>
          {r.unknown + r.assumed > 0 && (
            <div className="row-actions">
              <button className="btn btn-small" onClick={look}>
                Look at the pictures
              </button>
              <span className="small dim">{r.unknown > 0 ? `${plural(r.unknown, 'picture')} not counted yet: IV Studio doesn’t know the angle.` : `${plural(r.assumed, 'made shot')} counted as the angle asked for. Check they came out that way.`} Your local writer can look, about 10 to 20 seconds each, free.</span>
            </div>
          )}
          {!r.unknown && !r.gaps.length && <p className="small">Every angle is covered{r.kept < GOOD_SET ? `. ${GOOD_SET} or more pictures is a safer set.` : '.'}</p>}
        </>
      )}
    </section>
  )
}

// The missing shots, from one photo of them.
export function MissingShots({ t, n, act, trainingId, src }) {
  const [models, setModels] = useState(null)
  const [model, setModel] = useState('')
  const [picked, setPicked] = useState(null) // null: the suggested ones
  const load = () =>
    T()
      .shotModels()
      .then(setModels, (err) => setModels({ models: [], error: err.message }))
  useEffect(() => {
    load()
  }, [])
  const r = t.report
  const photos = t.stills.filter((s) => s.source === 'upload' && s.file && !s.out)
  if (!photos.length || !r?.gaps) return null
  const start = photos.find((s) => s.id === t.face?.stillId) || (t.face?.file ? null : photos[0])
  const chosen = picked || r.suggest
  const toggle = (id) => setPicked(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id])
  const made = new Set(t.stills.map((s) => s.shot).filter(Boolean))
  const fam = models?.models.find((m) => m.id === model) || models?.models[0]
  return (
    <section className="block create-step ps-shots">
      <StepHead n={n} title="Make the missing shots" sub="From one photo, free on your ComfyUI" />
      <p className="small dim">Pick your clearest photo of their face. A picture model makes the same person in new places, clothes and angles, two tries each. Keep only the ones that really look like them: a weak one teaches the LoRA a blend.</p>
      <div className="ps-start" role="radiogroup" aria-label="The photo to start from">
        {photos.map((s, i) => (
          <button key={s.id} role="radio" aria-checked={start?.id === s.id} aria-label={`Photo ${i + 1}`} className={start?.id === s.id ? 'on' : ''} onClick={() => act('Picking', () => T().useAsFace(trainingId, s.id))}>
            <img src={src(s.file)} alt="" />
          </button>
        ))}
      </div>
      <div className="ps-shotlist">
        {SHOTS.map((s) => (
          <button key={s.id} className={`wf-chip ${chosen.includes(s.id) ? 'on' : ''}`} aria-pressed={chosen.includes(s.id)} title={s.scene} onClick={() => toggle(s.id)}>
            {s.label}
            {made.has(s.id) && <span className="wf-chip-n mono">made</span>}
          </button>
        ))}
      </div>
      {r.unknown > 0 && !picked && <p className="small dim">These are picked from what’s known so far. Look at the pictures first and IV Studio picks only what’s really missing.</p>}
      {!models && <p className="mono small dim">Checking your picture models…</p>}
      {models?.error && (
        <div className="row-actions">
          <p className="small pink">{models.error}</p>
          <button className="btn btn-small" onClick={() => (setModels(null), load())}>
            Check again
          </button>
        </div>
      )}
      {fam && (
        <>
          <div className="row">
            <span className="row-label">Picture model</span>
            <select value={fam.id} aria-label="Picture model" onChange={(e) => setModel(e.target.value)}>
              {models.models.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>
          </div>
          <p className="small dim">
            {fam.note} Licence: {fam.licence}.
          </p>
          <button className="btn btn-primary" disabled={!t.consent || !chosen.length} onClick={() => act(`Queuing ${plural(chosen.length, 'shot')}`, () => T().makeShots(trainingId, { shots: chosen, model: fam.id, from: start?.id })).then((v) => v && setPicked(null))}>
            {chosen.length ? `Make ${plural(chosen.length, 'shot')}` : 'Pick a shot'}
          </button>
          {!t.consent && <p className="small pink">Tick the consent box above first.</p>}
        </>
      )}
    </section>
  )
}
