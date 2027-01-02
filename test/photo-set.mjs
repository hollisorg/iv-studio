// The photo set maker (photoset.js, photofacts.js, training.js): measuring pictures, what a set lacks, and the missing
// shots made from one photo. Real files through the bundled ffmpeg; a stand-in writer and picture service. No GPU.
//   node test/photo-set.mjs
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ff from 'ffmpeg-ffprobe-static'
import { photoFacts } from '../src/service/photofacts.js'
import { FRAMINGS, LIMITS, SHOTS, TARGETS, VIEWS, apart, copies, inSet, setReport, shotOf, shotPrompt, shownIn, tidyLook } from '../src/service/photoset.js'
import { withReference } from '../src/service/imagerefs.js'
import { captionItems } from '../src/service/loracaptions.js'
import { Trainings } from '../src/service/training.js'
import { AGENT_BLOCKED, chatAsk } from '../src/service/agentrun.js'

let failed = 0
let passed = 0
const check = (name, ok, more = '') => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !more ? '' : `: ${more}`}`)
  if (ok) passed++
  else failed++
}
const throws = async (fn, re) => {
  try {
    await fn()
    return false
  } catch (err) {
    return re.test(err.message) || (console.log('     said:', err.message), false)
  }
}
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-photo-set-'))
const FF = { ffmpeg: ff.ffmpegPath, ffprobe: ff.ffprobePath }
const make = (from, name, args = []) => {
  const out = path.join(tmp, name)
  const r = spawnSync(FF.ffmpeg, ['-v', 'error', '-y', '-i', from, ...args, '-frames:v', '1', out], { windowsHide: true })
  if (!fs.existsSync(out)) throw new Error(String(r.stderr))
  return out
}
const facts = (file) => photoFacts({ ...FF, file })

// ---------- measuring: IV Studio's own two characters, and changed copies of one ----------
const tess = path.join(root, 'resources', 'characters', 'tess.jpg')
const theo = path.join(root, 'resources', 'characters', 'theo.jpg')
const [a, b, half, soft, low, dark] = await Promise.all([tess, theo, make(tess, 'half.jpg', ['-vf', 'scale=iw*0.6:-2']), make(tess, 'soft.jpg', ['-vf', 'gblur=sigma=6']), make(tess, 'low.jpg', ['-q:v', '14']), make(tess, 'dark.jpg', ['-vf', 'eq=brightness=-0.7'])].map(facts))
check('a good picture passes the sharpness limit', a.sharp > LIMITS.sharp && b.sharp > LIMITS.sharp, `${a.sharp} ${b.sharp}`)
check('a blurred copy fails it', soft.sharp < LIMITS.sharp, soft.sharp)
check('a smaller or recompressed copy is a near copy', apart(a.hash, half.hash) <= LIMITS.near && apart(a.hash, low.hash) <= LIMITS.near, `${apart(a.hash, half.hash)} ${apart(a.hash, low.hash)}`)
check('two people are not', apart(a.hash, b.hash) > LIMITS.near, apart(a.hash, b.hash))
check('a near-black picture reads as dark', dark.light < LIMITS.dark, dark.light)
check('size is the file’s own, not the measured copy’s', half.w < a.w && a.w > 0)
fs.writeFileSync(path.join(tmp, 'broken.png'), 'not a picture')
check('a file that isn’t a picture says so', await throws(() => facts(path.join(tmp, 'broken.png')), /couldn’t be read/))

// ---------- the shots and what a set lacks ----------
check('every shot has a known view and framing, and its own id', SHOTS.every((s) => VIEWS[s.view] && FRAMINGS[s.framing]) && new Set(SHOTS.map((s) => s.id)).size === SHOTS.length)
check('every shot is dressed and lit differently', new Set(SHOTS.map((s) => s.scene.split('wearing')[1])).size === SHOTS.length)
check('no shot describes the face or hair (it would unbind from the trigger)', SHOTS.every((s) => !/\b(hair|eyes?|beard|skin|freckles)\b/i.test(s.scene)))
{
  const p = shotPrompt({ who: 'a man', shot: SHOTS[0], ref: '<Picture 1>' })
  check('the prompt names the photo the model’s way', p.includes('<Picture 1>') && p.includes(SHOTS[0].scene) && !p.includes('image 1') && p.includes('nothing from <Picture 1>'))
}
const F = (hash) => ({ w: 1200, h: 1600, sharp: 900, light: 110, hash })
const H = (n) => n.toString(16).repeat(64).slice(0, 64)
const still = (id, more = {}) => ({ id, source: 'upload', file: { path: `${id}.png` }, caption: '', candidates: [], pick: 0, ...more })
{
  const t = { kind: 'character', trigger: 'zx', stills: [still('a', { facts: F(H(1)), look: { view: 'front', framing: 'close', people: 1 } })] }
  const r = setReport(t)
  check('one selfie: short of everything it doesn’t show', r.gaps.length === 6 && r.view.front === 1)
  // the suggested shots, once made and kept, really close every gap
  t.stills.push(...r.suggest.map((id, i) => still(id, { source: 'made', shot: id, facts: F(H(i + 2)), pick: 0 })))
  const after = setReport({ ...t, stills: t.stills.map((s, i) => ({ ...s, facts: { ...s.facts, hash: null } })) })
  check('making the suggested shots closes every gap', after.gaps.length === 0, JSON.stringify(after.gaps))
  check('made shots count as asked for, and it says they weren’t looked at', after.assumed === r.suggest.length)
  check('and then nothing more is suggested', after.suggest.length === 0)
}
{
  const s = SHOTS.find((x) => x.framing === 'full')
  const base = { kind: 'character', trigger: 'zx', stills: [still('a')] }
  const before = setReport(base).suggest
  const during = setReport({ ...base, stills: [...base.stills, ...before.map((id) => still(`m${id}`, { source: 'made', shot: id, pick: null, file: null }))] })
  check('shots still rendering aren’t suggested again', before.includes(s.id) && during.suggest.length === 0, during.suggest.join())
}
{
  const t = { kind: 'character', trigger: 'zx', clips: [], stills: [
    still('big', { facts: F(H(5)), look: { view: 'front', framing: 'close', people: 1 } }),
    still('small', { facts: { ...F(H(5)), w: 300, h: 400 }, look: { view: 'front', framing: 'close', people: 1 } }),
    still('two', { facts: F(H(10)), look: { view: 'front', framing: 'full', people: 2, text: true } }),
    still('out', { out: true, facts: F(H(5)) })
  ] }
  const r = setReport(t)
  check('of two copies the bigger is kept and the other flagged', r.copies.length === 1 && r.copies[0][0] === 'big' && !r.flags.big && r.flags.small.some((f) => f.id === 'copy'))
  check('small, crowded and written-on pictures are flagged', r.flags.small.some((f) => f.id === 'small') && r.flags.two.map((f) => f.id).join() === 'people,text')
  check('a copy doesn’t count as another view', r.framing.close === 1)
  check('one left out isn’t in the set, checked or captioned', r.kept === 3 && !inSet(t.stills[3]) && captionItems(t, { only: 'all' }).length === 3)
  check('a chain of copies is one group', copies([still('1', { facts: F('0'.repeat(64)) }), still('2', { facts: F('f'.repeat(9) + '0'.repeat(55)) }), still('3', { facts: F('f'.repeat(18) + '0'.repeat(46)) })]).length === 1)
}
check('a style has no angles to fill', setReport({ kind: 'style', stills: [still('a', { facts: F(H(1)) })] }).gaps === undefined)
check('captions tell the angle when nobody has looked', shownIn({ caption: 'zx, a man, in a park, full body, three-quarter view' }).view === 'three_quarter' && shownIn({ caption: 'zx, chest-up, in profile by a window' }).framing === 'upper')
check('what the writer saw wins over the caption', shownIn({ caption: 'full body', look: { view: 'back', framing: 'close' } }).framing === 'close')
check('feet in the picture make it a full body', tidyLook({ view: 'front', framing: 'upper', feet: true, people: 1 }).framing === 'full' && tidyLook({ view: 'front', framing: 'upper', feet: false, people: 1 }).framing === 'upper')
check('a writer’s odd answer is tidied or refused', tidyLook({ view: 'front', framing: 'odd', people: '2' }).framing === null && (await throws(() => tidyLook({ view: '?', framing: '?' }), /couldn’t say/)))

// ---------- in a training ----------
const made = []
let families = [
  { id: 'zimage', label: 'Z', models: ['z'], reference: false, canReference: false },
  { id: 'fal-nano-banana-3', label: 'NB', engine: 'fal', models: ['x'], reference: true, canReference: true },
  { id: 'chatgpt', label: 'ChatGPT', engine: 'codex', models: ['y'], reference: true, canReference: true },
  { id: 'flux3', label: 'Flux 3 Klein', models: ['f3.safetensors'], reference: true, canReference: true, note: 'n', licence: 'l' },
  { id: 'qwen21', label: 'Qwen', models: [], reference: false, canReference: true }
]
const studio = {
  createProject: () => ({ id: 'p1' }),
  localCopy: async (f) => f.path || f.filename,
  refreshJob: async (id) => ({ status: 'success', outputs: [{ kind: 'image', path: tess, url: `u/${id}`, filename: 'tess.jpg' }] })
}
// told apart by the app's own rule (imagerefs.js), not by what this test says they can do
families = families.map(({ reference, canReference, ...f }) => withReference({ ...f, ready: f.models.length > 0, edit: f.models.length > 0 && f.id !== 'zimage' }))
const images = { status: async () => ({ families }), create: async (r) => (made.push(r), { id: `s${made.length}`, jobId: `j${made.length}`, seed: made.length }) }
let looks = 0
const tr = new Trainings({
  dataDir: path.join(tmp, 'data'), resourcesDir: tmp, studio, ...FF, onLog: () => {}, images: () => images,
  captioner: { writer: async () => ({ name: 'eyes', vision: true }), frames: async () => ['x'], chat: async () => (++looks === 2 ? { view: '?' } : { view: 'front', framing: 'close', people: 1, text: false }) }
})
const t0 = tr.create({ name: 'Mara Test', who: 'a woman in her thirties' })
const id = t0.id
check('photos need the consent box first', await throws(() => tr.addStills(id, [tess]), /agreed/))
tr.save(id, { consent: true })
const dir = path.join(tmp, 'photos')
fs.mkdirSync(dir)
fs.copyFileSync(tess, path.join(dir, '2.jpg'))
fs.copyFileSync(theo, path.join(dir, '10.jpg'))
fs.copyFileSync(make(tess, 'copy.jpg', ['-vf', 'scale=iw*0.5:-2']), path.join(dir, '11.jpg'))
fs.writeFileSync(path.join(dir, 'notes.txt'), 'x')
let t = tr.addStills(id, [dir])
check('a folder adds its pictures in order, and nothing else', t.stills.map((s) => path.basename(s.file.path)).join() === '2.jpg,10.jpg,11.jpg')
check('adding it again adds nothing twice', tr.addStills(id, [dir, path.join(dir, '2.jpg')]).stills.length === 3)
fs.mkdirSync(path.join(tmp, 'empty'))
check('an empty folder says so', await throws(() => tr.addStills(id, [path.join(tmp, 'empty')]), /no pictures/))
{
  // a picture that lives on a closed ComfyUI: nothing is held against it, and it's measured once it can be reached
  const real = studio.localCopy
  const gone = path.join(dir, '10.jpg')
  studio.localCopy = async (f) => (f.path === gone ? Promise.reject(new Error('fetch failed')) : real(f))
  const v = await tr.checkSet(id)
  const s = v.stills.find((x) => x.file.path === gone)
  check('one that can’t be reached is said, not saved as unreadable', v.check.away.join() === s.id && !s.facts && !v.report.flags[s.id] && v.report.unchecked === 1)
  studio.localCopy = real
  const again = await tr.checkSet(id)
  check('and is checked the next time', again.check.away.length === 0 && again.report.unchecked === 0 && !!again.stills.find((x) => x.id === s.id).facts.hash)
  const t = tr.create({ name: 'Broken', who: 'a man' })
  tr.save(t.id, { consent: true })
  tr.addStills(t.id, [path.join(tmp, 'broken.png')])
  const [firstCheck, b] = await Promise.all([tr.checkSet(id), tr.checkSet(t.id)])
  check('opening another photo set mid-check waits for the first and measures both', firstCheck.report.unchecked === 0 && !b.check.away.length && !tr.checking)
  const [bad, retry] = await Promise.allSettled([tr.checkSet('00000000'), tr.checkSet(id)])
  check('a failed check releases the next set', bad.status === 'rejected' && retry.status === 'fulfilled' && retry.value.report.unchecked === 0)
  check('a file that really can’t be opened still says so', b.report.unchecked === 0 && b.report.flags[b.stills[0].id][0].id === 'unreadable')
}
let r = await tr.checkSet(id)
check('checking measures each one and finds the copy', r.report.unchecked === 0 && r.report.copies.length === 1 && looks === 0, JSON.stringify(r.report.copies))
r = await tr.checkSet(id, { look: true })
check('looking keeps going past one it can’t sort', r.check.looked === 2 && r.check.failed.length === 1, JSON.stringify(r.check))
await tr.checkSet(id, { look: true })
check('and looks only at that one the next time', looks === 4, looks)
const [first, , copy] = r.stills.map((s) => s.id)
tr.keepStill(id, copy, false)
check('leaving one out keeps its file but not in the dataset', (await tr.buildDataset(id)).stills === 2 && tr.get(id).stills.length === 3 && fs.existsSync(path.join(dir, '11.jpg')))
tr.keepStill(id, copy, true)
check('and it can go back', (await tr.buildDataset(id)).stills === 3)

check('three photos are still Design, four pictures are Clips', tr.stepOf(tr.get(id)) === 'design' && tr.stepOf({ stills: [1, 2, 3, 4].map(() => still('x')), clips: [] }) === 'clips' && tr.stepOf({ stills: [still('x')], clips: [{}] }) === 'clips')

const m = await tr.shotModels()
check('only free models on their own ComfyUI are offered, never a paid one or a plan', m.models.map((x) => x.id).join() === 'flux3' && m.missing.join() === 'Qwen', JSON.stringify(m))
t = await tr.makeShots(id, { shots: ['full-walk', 'close-side'], from: first })
check('two tries of each shot, from the photo picked, kept out of the gallery', made.length === 4 && made.every((x) => x.mode === 'reference' && x.model === 'f3.safetensors' && x.refs[0] === path.join(dir, '2.jpg') && x.tag === 'training' && x.count === 1))
check('the photo is the face now', t.face.stillId === first && t.face.file.path === path.join(dir, '2.jpg'))
const shot = t.stills.find((s) => s.shot === 'full-walk')
check('a made shot has a caption without the face, and waits for a pick', shot.caption === `${t.trigger}, a woman in her thirties, ${shotOf('full-walk').scene}` && !inSet(shot))
let v = await tr.refresh(id)
tr.pickStill(id, shot.id, { pick: 1, file: v.jobs[shot.candidates[1].jobId].outputs[0] })
v = await tr.refresh(id)
check('picked, it is in the set and counts for its angle', v.report.framing.full === 1 && v.report.kept === 4 && v.report.unchecked === 1)
t = await tr.rerollStill(id, shot.id)
check('one more try uses the same photo and model', t.stills.find((s) => s.id === shot.id).candidates.length === 3 && made[4].refs[0] === made[0].refs[0])
check('designed scenes aren’t made from a photo face', await throws(() => tr.designScenes(id), /came from a photo/))
check('an unknown shot or model is refused by name', (await throws(() => tr.makeShots(id, { shots: ['moon'] }), /No shot "moon"/)) && (await throws(() => tr.makeShots(id, { shots: ['full-sit'], model: 'zimage' }), /isn't ready/)))
families = families.filter((f) => f.id !== 'flux3')
check('with no model ready, it says what to set up', await throws(() => tr.makeShots(id, { shots: ['full-sit'] }), /Setup/))
studio.comfy = { remote: true }
check('never on a rented GPU: it says to turn the cloud off', await throws(() => tr.makeShots(id, { shots: ['full-sit'] }), /Render on cloud/))
studio.comfy = { remote: false }
images.status = async () => ({ families: [], comfyError: 'refused' })
check('with ComfyUI closed, it says that', await throws(() => tr.makeShots(id, { shots: ['full-sit'] }), /ComfyUI isn’t answering/))
check('a style can’t have shots made', await throws(() => tr.makeShots(tr.create({ name: 'Look', kind: 'style' }).id), /no person/))
check('agents: blocked in a Dashboard run, asked about in a chat', AGENT_BLOCKED.has('make_training_shots') && !!chatAsk('make_training_shots', {}, { settings: {} }))

fs.rmSync(tmp, { recursive: true, force: true })
console.log(`\n${passed} passed, ${failed} failed`)
process.exit(failed ? 1 : 0)
