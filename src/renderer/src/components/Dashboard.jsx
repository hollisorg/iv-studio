import { useEffect, useState, lazy, Suspense } from 'react'
import { fileUrl } from './edit/model'
import { media } from '../media'
import { ART } from './Hero'
import Stage from './Stage'
import QuickBar from './AudioQuick'
import { sendIdea } from './PromptWriter'
import { toSets, Viewer } from './MediaLibrary'
import { Poster, Rail } from './PosterRails'
import Loading from './Loading'
import { AgentPanel, useAgentRun } from './AgentRun'
import WhatsNew, { NewsChip } from './WhatsNew'
import { askAgent, useAgentName } from './ChatPanel'
import { ask } from './Confirm'
import { frameHuntBest, isRunning, watchRenders } from '../renders'

// The home page (Matthew 2026-12-01: the Dashboard in the "clean new card look" of Shots and the rest): start
// something in one click, pick up the latest renders, and the cast with their voices, each a row of posters
// (PosterRails.jsx) you scroll with the wheel or arrows. Each Start something poster shows its page's own banner art.
const QUICK = [
  ['shot', 'Shot', 'An idea in plain words becomes H3 previews.', 'shots', 'camera'],
  ['picture', 'Picture', 'Make or edit a picture with your image models.', 'library', 'look'],
  ['film', 'Short film', 'A script becomes shots, takes and a rough cut.', 'projects', 'clapper'],
  ['edit', 'Edit', 'Your renders, music and titles on a timeline.', 'edit', 'film'],
  ['music', 'Song', 'A song or a score, made on this PC.', 'music', 'music'],
  ['line', 'Voice line', "Words in a character's own voice.", 'lines', 'tune'],
  ['sizzle', 'Website film', 'A web address becomes a promo film.', 'sizzle', 'screen'],
  ['character', 'Character', 'Design and train a recurring actor.', 'characters', 'cast']
]
const RECENT = 12
// Recent's sounds have no picture: their page's art stands in
const SOUND_ART = { music: 'music', voice: 'lines' }
const TYPE_WORD = { video: 'Video', image: 'Picture', music: 'Song', voice: 'Voice line' }
const fileSrc = (file) => (file.path ? fileUrl(file.path) : media(file.url))
const secs = (d) => (d ? (d >= 60 ? `${Math.floor(d / 60)}:${String(Math.round(d % 60)).padStart(2, '0')}` : `${Math.round(d)}s`) : null)
const day = (at) => (at ? new Date(at).toLocaleDateString() : '')

// Your recipes (recipes.js): requests that worked in the chat, saved by its agent when you asked ("save this as a
// recipe"). A click sends it to the chat again; × takes the button away.
function Recipes({ notify }) {
  const [list, setList] = useState([])
  const agent = useAgentName()
  useEffect(() => {
    window.ivstudio.recipes.list().then(setList, () => {})
    return window.ivstudio.recipes.onChange(setList)
  }, [])
  if (!list.length) return null
  async function remove(r) {
    if (!(await ask({ title: `Remove “${r.name}”?`, message: 'The button goes from the Dashboard. You can ask the chat to save it again.', confirm: 'Remove it' }))) return
    try {
      setList(await window.ivstudio.recipes.remove(r.id))
    } catch (err) {
      notify(err.message)
    }
  }
  return (
    <div className="dash-recipes">
      <p className="mono small dim">Your recipes{agent ? ` · ${agent} makes them again` : ''}</p>
      <div className="recipe-row">
        {list.map((r) => (
          <span key={r.id} className="recipe">
            <button className="recipe-go" disabled={!agent} title={agent ? r.instruction : 'Install Claude or ChatGPT to use recipes'} onClick={() => askAgent({ text: r.instruction, about: `the recipe “${r.name}”`, send: true })}>
              <span className="recipe-name">{r.name}</span>
              {r.note && <span className="small dim">{r.note}</span>}
            </button>
            <button className="lora-chip-x recipe-x" aria-label={`Remove the recipe ${r.name}`} onClick={() => remove(r)}>
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  )
}

// the game only loads when someone presses Play
const FrameHunt = lazy(() => import('./FrameHunt'))

// While something renders: Frame Hunt, with your best, a click away
function WhileYouWait() {
  const [running, setRunning] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [best, setBest] = useState(frameHuntBest)
  useEffect(() => watchRenders((list) => setRunning(list.filter(isRunning).length)), [])
  useEffect(() => {
    if (!playing) setBest(frameHuntBest())
  }, [playing])
  useEffect(() => {
    if (!playing) return
    const key = (e) => e.key === 'Escape' && setPlaying(false)
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [playing])
  if (!running && !playing) return null
  return (
    <>
      <div className="while-you-wait">
        <span className="mono while-you-wait-kicker">{running ? `${running} rendering · while you wait` : 'While you wait'}</span>
        <span className="while-you-wait-name">Frame Hunt</span>
        <span className="mono small dim">{best.score ? `Your best: ${best.score} · level ${best.level}` : 'No best yet'}</span>
        <button className="btn btn-small btn-primary" onClick={() => setPlaying(true)}>
          ▶ Play
        </button>
      </div>
      {playing && (
        <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && setPlaying(false)}>
          <div className="modal render-popup" role="dialog" aria-modal="true" aria-label="Frame Hunt">
            <div className="modal-head">
              <span className="mono render-popup-kicker">While you wait</span>
              <span className="spacer" />
              <button className="lora-chip-x" aria-label="Close" onClick={() => setPlaying(false)}>
                ×
              </button>
            </div>
            <Suspense fallback={<p className="small dim">Loading the game…</p>}>
              <FrameHunt />
            </Suspense>
          </div>
        </div>
      )}
    </>
  )
}

export default function Dashboard(ctx) {
  const { characters, start, startShotWith, go, notify, info, setup } = ctx
  const [idea, setIdea] = useState('')
  // a Mac has no NVIDIA GPU for H3: until the cloud is on, say where shots render
  const macLocal = info?.platform === 'darwin' && setup && !setup.remote
  const [items, setItems] = useState(null)
  const [edits, setEdits] = useState([])
  const [voices, setVoices] = useState([])
  const [ready, setReady] = useState([])
  const [open, setOpen] = useState(null)
  const [newsOpen, setNewsOpen] = useState(false)
  // the person's own Claude Code or Codex can make the idea here instead (AgentRun.jsx)
  const agent = useAgentRun()
  const agentBusy = agent?.run?.status === 'running'
  const letAgent = async () => {
    try {
      await window.ivstudio.agentRun.start(idea)
      setIdea('')
    } catch (err) {
      notify(err.message)
    }
  }
  useEffect(() => {
    window.ivstudio.library.all().then(setItems, (err) => (notify(err.message), setItems([])))
    window.ivstudio.edits.list().then(setEdits, () => {})
    window.ivstudio.voices.list().then(setVoices, () => {})
    window.ivstudio.characters.catalog().then(setReady, () => {})
  }, [])
  const sets = items ? toSets(items).slice(0, RECENT) : []
  const face = (c) => c.picture || ready.find((r) => r.id === c.id)?.picture
  const voiceOf = (c) => voices.find((v) => v.id === c.voiceId)

  return (
    <div className="dashboard">
      <Stage effect="pulse" art="eye" title="What if?" kicker="Infinite Variance Studio" help="home">
        {/* straight into Create, where the prompt writer turns the words into a shot (PromptWriter sendIdea) */}
        <QuickBar
          label="What do you want to make?"
          placeholder="What do you want to make? A fox crossing a frozen lake at dawn…"
          value={idea}
          onChange={setIdea}
          goLabel="Make it"
          disabled={!idea.trim()}
          onGo={() => (start('shot'), sendIdea(idea, true), setIdea(''))}
          after={
            agent?.pick && (
              <button
                className="btn agent-go"
                disabled={!idea.trim() || agentBusy || agent.cloud}
                title={agent.cloud ? `${agent.name} only renders on this PC: switch Cloud to This PC to use it` : agentBusy ? `${agent.name} is still working on the last idea` : `${agent.name} writes the prompt and renders the previews here, on this PC`}
                onClick={letAgent}
              >
                Let {agent.name} make it
              </button>
            )
          }
        />
      </Stage>
      <AgentPanel run={agent?.run} go={go} onStop={() => window.ivstudio.agentRun.stop().catch((err) => notify(err.message))} onDismiss={() => window.ivstudio.agentRun.dismiss().catch(() => {})} />
      {/* once after an update: a small button that opens what this version brought (news.js, WhatsNew.jsx); all of
          it stays on Settings → Updates */}
      <NewsChip news={ctx.news} onOpen={() => setNewsOpen(true)} onDismiss={ctx.dismissNews} />
      <WhileYouWait />
      {newsOpen && ctx.news && <WhatsNew news={ctx.news} go={go} onClose={() => (setNewsOpen(false), ctx.dismissNews())} />}
      {macLocal && (
        <p className="notice">
          On a Mac, shots render in the cloud: MiniMax H3 needs an NVIDIA graphics card. Set up your own RunPod or Modal account, or Comfy Cloud, and IV Studio sends the work there.{' '}
          <button className="link-btn" onClick={() => go('cloud')}>
            Set up the cloud →
          </button>
        </p>
      )}

      {/* the same rows of posters as Projects, Shots and Edit (PosterRails.jsx) */}
      <div className="proj-rails dash-rails">
        <Rail label="Start something" className="dash-start">
          {QUICK.map(([id, title, blurb, art, ico], n) => (
            <Poster key={id} n={n} kind="new" art={ART[art]} icon={ico} plus="+ New" name={title} sub={blurb} onClick={() => start(id)} />
          ))}
        </Rail>
        <Recipes notify={notify} />

        <Rail label="Recent" className="dash-recent" more={['Everything in the Library', () => go('media')]}>
          {items === null && <Loading label="Loading your renders" />}
          {items && sets.length === 0 && <p className="dim dash-rail-empty">Nothing made yet. Start with a shot or a picture above.</p>}
          {sets.map((s, n) => {
            const c = s.cover
            const count = s.items.length
            return (
              <Poster
                key={s.key}
                n={n}
                video={c.type === 'video' ? fileSrc(c.file) : null}
                art={c.type === 'image' ? fileSrc(c.file) : SOUND_ART[c.type] ? ART[SOUND_ART[c.type]] : null}
                cover={c.type === 'image'}
                plus={[s.group || TYPE_WORD[c.type], count > 1 && `${count} ${c.type === 'image' ? 'pictures' : 'versions'}`].filter(Boolean).join(' · ')}
                name={s.name}
                sub={[c.tile || [c.detail, secs(c.duration)].filter(Boolean).join(' · ') || c.variant, day(s.at)].filter(Boolean).join(' · ')}
                title={s.name}
                onClick={() => setOpen([n, 0])}
              />
            )
          })}
        </Rail>
        {open && sets[open[0]] && <Viewer sets={sets} at={open} setAt={setOpen} onClose={() => setOpen(null)} onDeleted={() => (setOpen(null), notify('Deleted.', 'ok'), window.ivstudio.library.all().then(setItems, () => {}))} edits={edits} {...ctx} />}

        <Rail label="Your cast" className="dash-cast" more={['All characters', () => go('characters')]}>
          {characters.map((c, n) => {
            const v = voiceOf(c)
            return (
              <Poster
                key={c.id}
                n={n}
                art={face(c) ? fileUrl(face(c)) : ART.characters}
                cover={!!face(c)}
                aspect="3:4"
                plus={v ? `Voice · ${v.name}` : 'No voice yet'}
                name={c.name}
                sub="New shot with them"
                title={`A new shot with ${c.name}`}
                onClick={() => startShotWith(c.id)}
                corner={v ? { label: 'Say a line', icon: 'tune', onClick: () => start('line') } : null}
              />
            )
          })}
          <Poster n={characters.length} kind="new" art={ART.characters} icon="cast" plus="+ New" name="A character" sub={characters.length ? 'Design or train another actor.' : 'Get Tess or Theo, or train your own.'} onClick={() => start('character')} />
        </Rail>
      </div>
    </div>
  )
}
