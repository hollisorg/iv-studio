import { useMemo, useEffect, useRef, useState } from 'react'
import { media } from '../media'
import Stage from './Stage'
import QuickBar from './AudioQuick'
import TileDelete from './TileDelete'
import { deleteMany, SelectBar, SelectButton, selectProps, Tick, useMultiSelect } from './MultiSelect'
import Loading from './Loading'
import { dayGroup, groupBy, WHEN, inWhen, Chips, Near, useMore, Groups, FilterPanel } from './ShelfKit'
import { CoverPicker, Poster, Rail } from './PosterRails'
import { fileUrl } from './edit/model'
import shotText from '../assets/pages/create.webp'
import shotFrames from '../assets/pages/library.webp'
import shotRefs from '../assets/pages/characters.webp'
import shotContinue from '../assets/pages/sequences.webp'
import shotKeyframes from '../assets/workflows/keyframes.webp'
import shotSequence from '../assets/workflows/sequences.webp'

// Shots: every shot, newest first, a group per day. Status, when, kind of shot, who's in it and its shape filter
// it; search and sort sit beside them. Tiles load their video only once they're near the screen, and more tiles
// arrive as you scroll, so a long history opens at once.

export { groupBy }
export const whenGroup = dayGroup

const when = (at) => new Date(at).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const MODES = [
  ['text', 'Text'],
  ['reference', 'References'],
  ['frames', 'Frames'],
  ['continue', 'Continue']
]
const SORTS = [
  ['new', 'Newest'],
  ['old', 'Oldest'],
  ['name', 'Name'],
  ['runs', 'Most runs']
]
const isDone = (p) => p.finals > 0
const isOpen = (p) => p.running || (!p.finals && p.jobCount)

// ms: Select mode (MultiSelect.jsx): the tile is a checkbox then
function ShotTile({ p, onOpen, onDelete, ms }) {
  const ref = useRef(null)
  const status = p.running ? ['rendering', 'Rendering'] : p.finals > 0 ? ['done', p.finals === 1 ? 'Finished' : `${p.finals} finals`] : ['takes', p.jobCount ? 'Takes to pick' : 'Empty']
  const key = `project:${p.id}`
  return (
    <div className="tile-wrap shelf-item">
      <button className="shelf-tile" onClick={onOpen} onMouseEnter={() => ref.current?.play?.().catch(() => {})} onMouseLeave={() => ref.current && (ref.current.pause(), (ref.current.currentTime = 0.3))} {...selectProps(ms, key, p.name)}>
        <Tick ms={ms} on={ms.has(key)} />
        <span className="shelf-media">
          {p.cover ? (
            <Near className="shelf-near">
              <video ref={ref} src={`${media(p.cover)}#t=0.3`} muted loop playsInline preload="metadata" />
            </Near>
          ) : (
            <span className="shelf-empty mono">No take yet</span>
          )}
          <span className={`shelf-status mono ${status[0]}`}>
            {status[0] === 'rendering' && <span className="shelf-dot" />}
            {status[1]}
          </span>
          {p.aspect && <span className="shelf-format mono">{p.aspect}</span>}
          {p.cover && (
            <span className="shelf-play" aria-hidden="true">
              ▶
            </span>
          )}
        </span>
        <span className="shelf-body">
          <span className="shelf-name">{p.name}</span>
          <span className="shelf-meta mono">
            <span>{[MODES.find(([m]) => m === p.mode)?.[1], `${p.jobCount} run${p.jobCount === 1 ? '' : 's'}`].filter(Boolean).join(' · ')}</span>
            <span>{when(p.updatedAt)}</span>
          </span>
        </span>
      </button>
      {!ms.on && onDelete}
    </div>
  )
}

// Shots' "New shot / pick up where you left off" (Matthew 2026-11-30, "how do we do the same with shots, edits
// pages"): Start new opens Create already on each way of making a shot (or the Keyframes and Sequences workflows);
// Continue puts shots waiting for you to pick a take first, then the ones rendering, then the newest. A shot's cover is
// its newest take, playing silently under the pointer, unless the person picked one ("lets have it auto pick a cover
// but they can edit it and set their own").
const SHOT_POSTERS = [
  { id: 'text', name: 'From words', sub: 'Describe it; nothing else needed.', icon: 'idea', art: shotText },
  { id: 'frames', name: 'From a picture', sub: 'It opens on your picture, and can end on another.', icon: 'camera', art: shotFrames },
  { id: 'reference', name: 'With references', sub: 'Your characters, places or product steer it.', icon: 'cast', art: shotRefs },
  { id: 'continue', name: 'Continue a video', sub: 'Picks up where a video ends and keeps going.', icon: 'play', art: shotContinue },
  { id: 'keyframes', page: 'keyframes', name: 'Keyframes', sub: 'Pictures at set times, filled in between.', icon: 'board', art: shotKeyframes },
  { id: 'sequences', page: 'sequences', name: 'A sequence', sub: 'Shots in a row, one continuous scene.', icon: 'clapper', art: shotSequence }
]
const SHOT_MODE = { text: 'Text', reference: 'References', frames: 'First frame', continue: 'Continue' }
// waiting for a pick first, then rendering, then the rest; newest first within each
export const shotRank = (p) => (p.previews && !p.finals && !p.running ? 0 : p.running ? 1 : 2)
function ShotRails({ projects, openShot, go, notify, reload }) {
  const [covering, setCovering] = useState(null)
  const recent = [...(projects || [])].sort((a, b) => shotRank(a) - shotRank(b) || String(b.updatedAt).localeCompare(String(a.updatedAt))).slice(0, 12)
  const start = (k) => (k.page ? go(k.page) : window.dispatchEvent(new CustomEvent('iv:go', { detail: { page: 'create', create: 'video', mode: k.id } })))
  const status = (p) => (shotRank(p) === 0 ? 'Pick a take' : p.running ? 'Rendering…' : p.finals ? 'Finished' : p.jobCount ? 'Takes ready' : 'No takes yet')
  return (
    <div className="proj-rails">
      <Rail label="Start new">
        {SHOT_POSTERS.map((k, n) => (
          <Poster key={k.id} n={n} kind="new" art={k.art} icon={k.icon} plus="+ New shot" name={k.name} sub={k.sub} onClick={() => start(k)} />
        ))}
      </Rail>
      {recent.length > 0 && (
        <Rail label="Continue">
          {recent.map((p, n) => (
            <Poster
              key={p.id}
              n={n}
              art={p.coverPicture ? fileUrl(p.coverPicture) : !p.cover ? shotText : null}
              cover={!!p.coverPicture}
              video={!p.coverPicture && p.cover ? media(p.cover) : null}
              aspect={p.coverPicture ? null : p.aspect}
              plus={[status(p), SHOT_MODE[p.mode]].filter(Boolean).join(' · ')}
              name={p.name}
              sub={`${p.jobCount} run${p.jobCount === 1 ? '' : 's'}${p.aspect ? ` · ${p.aspect}` : ''}`}
              onClick={() => openShot(p.id)}
              onCover={() => setCovering(p)}
            />
          ))}
        </Rail>
      )}
      {covering && (
        <CoverPicker
          name={covering.name}
          picked={covering.coverPicked}
          current={covering.coverPicture}
          load={() => window.ivstudio.projects.coverChoices(covering.id)}
          save={(file) => window.ivstudio.projects.setCover(covering.id, file)}
          empty="No takes yet: pick a picture from this PC, or film it first."
          notify={notify}
          onSaved={reload}
          onClose={() => setCovering(null)}
        />
      )}
    </div>
  )
}

export default function Library({ openShot, go, notify, characters = [] }) {
  const [projects, setProjects] = useState(null)
  const [q, setQ] = useState('')
  const [show, setShow] = useState('all')
  const [period, setPeriod] = useState('any')
  const [mode, setMode] = useState('all')
  const [who, setWho] = useState('all')
  const [shape, setShape] = useState('all')
  const [sort, setSort] = useState('new')

  const reload = () => window.ivstudio.projects.list().then(setProjects)
  useEffect(() => {
    reload()
  }, [])

  const all = projects || []
  // who's in it: one of your characters, nobody, or a character that's since gone
  const whoOf = (p) => (p.character === 'none' || characters.some((c) => c.id === p.character) ? p.character : 'other')
  const now = Date.now()
  // each filter's own test, so a row's counts show what the other filters leave
  const tests = {
    show: (p) => show === 'all' || (show === 'done' ? isDone(p) : isOpen(p)),
    period: (p) => inWhen(period, p.updatedAt, now),
    mode: (p) => mode === 'all' || p.mode === mode,
    who: (p) => who === 'all' || whoOf(p) === who,
    shape: (p) => shape === 'all' || p.aspect === shape,
    q: (p) => !q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())
  }
  const passing = (except) => all.filter((p) => Object.entries(tests).every(([k, t]) => k === except || t(p)))
  const count = (except, fn) => passing(except).filter(fn).length

  const key = `${q}|${show}|${period}|${mode}|${who}|${shape}|${sort}`
  const shown = useMemo(() => {
    const list = passing()
    if (sort === 'old') return [...list].reverse()
    if (sort === 'name') return [...list].sort((a, b) => a.name.localeCompare(b.name))
    if (sort === 'runs') return [...list].sort((a, b) => b.jobCount - a.jobCount)
    return list
  }, [projects, key])
  const groups = sort === 'name' ? [['A to Z', shown]] : sort === 'runs' ? [['Most runs first', shown]] : groupBy(shown, (p) => dayGroup(p.updatedAt, now))
  const [limit, more] = useMore(shown.length, 36, key)
  // Select, then Delete (MultiSelect.jsx): Select all takes every shot the filters and search leave
  const ms = useMultiSelect(useMemo(() => shown.map((p) => `project:${p.id}`), [shown]))
  const [deleting, setDeleting] = useState(false)
  const deletePicked = async () => {
    await deleteMany(ms.keys(), { notify, onStart: () => setDeleting(true), after: () => (ms.stop(), reload()) })
    setDeleting(false)
  }

  const people = [...new Set(all.map(whoOf))]
  const shapes = [...new Set(all.map((p) => p.aspect).filter(Boolean))]
  const nameOf = (id) => (id === 'none' ? 'Nobody' : id === 'other' ? 'Someone else' : characters.find((c) => c.id === id)?.name?.split(' ')[0] || id)
  const clear = () => (setPeriod('any'), setMode('all'), setWho('all'), setShape('all'))

  return (
    <div className={`library shelf-page ${ms.on ? 'ms-picking' : ''}`}>
      <Stage effect="projector" art="shots" title="Shots" kicker="Infinite Variance">
        <QuickBar search label="Search shots" placeholder="Search your shots, even the words of a prompt" value={q} onChange={setQ} results=".shelf-tools" found={shown.length} noun="shot" alt={{ label: '+ New shot', onClick: () => go('create') }} />
      </Stage>
      <ShotRails projects={projects} openShot={openShot} go={go} notify={notify} reload={reload} />
      <p className="lede">
        Every shot you've made.
        <span className="lede-small dim">Open one to watch its takes, pick the best, finish it at full size, or try again from the same settings.</span>
      </p>
      <div className="shelf-tools">
        <div className="shelf-bar">
          <div className="segmented" role="tablist" aria-label="Show">
            {[
              ['all', 'All', count('show', () => true)],
              ['done', 'Finished', count('show', isDone)],
              ['open', 'To pick or rendering', count('show', isOpen)]
            ].map(([id, label, n]) => (
              <button key={id} role="tab" aria-selected={show === id} className={show === id ? 'on' : ''} onClick={() => setShow(id)}>
                {label} <span className="dim">{n}</span>
              </button>
            ))}
          </div>
          <label className="shelf-sort mono">
            Sort
            <select value={sort} onChange={(e) => setSort(e.target.value)}>
              {SORTS.map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <SelectButton ms={ms} disabled={!shown.length} />
        </div>
        {all.length > 0 && (
          <FilterPanel
            id="shots"
            total={all.length}
            shown={shown.length}
            onClear={clear}
            active={[period !== 'any' && WHEN.find(([w]) => w === period)[1], mode !== 'all' && MODES.find(([m]) => m === mode)?.[1], who !== 'all' && nameOf(who), shape !== 'all' && shape].filter(Boolean)}
          >
            <Chips label="When" value={period} onChange={setPeriod} options={WHEN.map(([id, label]) => [id, label, id === 'any' ? undefined : count('period', (p) => inWhen(id, p.updatedAt, now))])} />
            <Chips label="Kind" value={mode} onChange={setMode} options={[['all', 'Any'], ...MODES.map(([id, label]) => [id, label, count('mode', (p) => p.mode === id)])]} />
            {people.length > 1 && <Chips label="Who" value={who} onChange={setWho} options={[['all', 'Anyone'], ...people.map((id) => [id, nameOf(id), count('who', (p) => whoOf(p) === id)])]} />}
            {shapes.length > 1 && <Chips label="Shape" value={shape} onChange={setShape} options={[['all', 'Any'], ...shapes.map((a) => [a, a, count('shape', (p) => p.aspect === a)])]} />}
          </FilterPanel>
        )}
      </div>
      {projects === null && <Loading label="Loading your shots" />}
      {projects?.length === 0 && (
        <div className="shelf-blank">
          <p>Nothing yet.</p>
          <button className="btn btn-primary" onClick={() => go('create')}>
            Make your first shot
          </button>
        </div>
      )}
      {projects?.length > 0 && shown.length === 0 && (
        <p className="dim">
          No shots match.{' '}
          <button className="link-btn" onClick={() => (clear(), setQ(''), setShow('all'))}>
            Show them all
          </button>
        </p>
      )}
      <Groups
        groups={groups}
        limit={limit}
        render={(p) => (
          <ShotTile
            key={p.id}
            p={p}
            ms={ms}
            onOpen={() => openShot(p.id)}
            onDelete={<TileDelete name={p.name} keeps="Its videos stay in ComfyUI's output folder." notify={notify} onDelete={async () => (await window.ivstudio.projects.delete(p.id), setProjects(await window.ivstudio.projects.list()))} />}
          />
        )}
      />
      {more}
      <SelectBar ms={ms} matching={shown.length} shown={Math.min(limit, shown.length)} onDelete={deletePicked} busy={deleting} />
    </div>
  )
}
