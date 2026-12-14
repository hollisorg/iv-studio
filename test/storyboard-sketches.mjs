// Storyboard sketches (GitHub #114, #116, #117, #118, #119). The real Productions with a stand-in Images: nothing is
// drawn, the test reads what each sketch would be sent.
//   #116 a shot never sends more pictures than the drawing model takes (the place, then the faces with the speaker
//        first, then props; the rest named in words); a shot that can't be drawn is marked and the others still are;
//        a role that doesn't speak can be taken out of the film, and isn't drawn again
//   #117 Redraw every sketch: every shot gets a new sketch, the plan and prompts stay
//   #118 the sketch names its pictures the model's way (<Picture 1>, <image1>), shows the shot's first moment, each
//        person once, and no written words
//   #119 a prop's picture goes into the sketch; props match the head of the name, compounds, other names and the
//        prompt, and a shot can add or take off a prop
//   #118 words that aren't English go into English for the sketch once (one writer call), kept until they change;
//        English costs no call; a writer that fails leaves the original words and a note
//   #114 the sketch size follows the model (Qwen Image 2.1 at 1 MP), and "Best on this PC" says what it really uses
//   node test/storyboard-sketches.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Productions, sketchPrompt } from '../src/service/productions.js'
import { IMAGE_FAMILIES } from '../src/service/images.js'
import { autoPictureModels, faceKeepers, firstMoment, looksEnglish, propMatches, shotProps, sketchMegapixels, sketchRefs } from '../src/service/sketchplan.js'

let passed = 0
let failed = 0
const ok = async (name, fn) => {
  try {
    await fn()
    passed++
    console.log(`ok   ${name}`)
  } catch (err) {
    failed++
    console.log(`FAIL ${name}\n${err.stack || err}`)
  }
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'iv-sketch-'))
const pic = (name) => {
  const f = path.join(dir, `${name}.png`)
  fs.writeFileSync(f, 'png')
  return f
}
const [bridge, rene, holo, alien, rover, bike] = ['bridge', 'rene', 'holo', 'alien', 'rover', 'bike'].map(pic)

// this PC's picture models, as images.status() lists them
const FAM = {
  qwen21: { id: 'qwen21', label: 'Qwen Image 2.1', ready: true, models: ['qwen_image_2.1_int8.safetensors'], edit: true, maxRefs: 3, sketchMp: 1 },
  h3image: { id: 'h3image', label: 'MiniMax H3 Image', ready: true, models: ['minimax_h3_image_int8.safetensors'], edit: true, maxRefs: 16, sizes: [4, 8, 16] },
  flux2: { id: 'flux2', label: 'Flux.2 Klein 9B', ready: true, models: ['flux2-klein-9b.safetensors'], edit: true, maxRefs: 6 },
  zimage: { id: 'zimage', label: 'Z-Image Turbo', ready: true, models: ['z_image_turbo.safetensors'], edit: false, maxRefs: 6 },
  krea2: { id: 'krea2', label: 'Krea 2', ready: true, models: ['krea2.safetensors'], edit: true, maxRefs: 1 }
}
// a stand-in Images: keeps every request, refuses any with more pictures than the model takes (as Images.create does)
// and any prompt with BROKEN in it
function standIn(families) {
  const sent = []
  const recs = {}
  return {
    sent,
    recs,
    status: async () => ({ families }),
    create: async (req) => {
      const fam = families.find((f) => f.models.includes(req.model))
      if (req.mode === 'edit' && req.refs.length > (fam.maxRefs || 6)) throw new Error(`${fam.label} takes up to ${fam.maxRefs} reference pictures.`)
      if (/BROKEN/.test(req.prompt)) throw new Error('No picture at C:\\gone.png.')
      sent.push({ ...req, family: fam.id })
      const id = `set${sent.length}`
      recs[id] = { id, status: 'pending', files: [] }
      return { id }
    },
    get: async (id) => recs[id]
  }
}

// a film on a starship bridge: Rene speaks; a hologram, an alien figure and a rover are only on screens
function film(families, { picture = 'auto' } = {}) {
  const images = standIn(families)
  const films = new Productions({ dataDir: fs.mkdtempSync(path.join(dir, 'data-')), studio: () => ({ characters: () => [], listJobs: () => [], gpuBusy: async () => false }), images: () => images })
  // a stand-in writer: every call is kept; it gives the texts back as they are
  films.asked = []
  films.askWriter = async (w, { user }) => {
    const { texts } = JSON.parse(user)
    films.asked.push(texts)
    return { english: texts }
  }
  let p = films.create({ name: 'Bridge', script: 'INT. BRIDGE - NIGHT\n\nRene watches the screens.\n\nRENE\nWe are not alone.\n' })
  p = films.update(p.id, {
    cast: [
      { as: 'Rene', characterId: null, description: 'forties, short grey hair', face: rene },
      { as: 'Hologram', characterId: null, description: 'a small glowing woman', face: holo },
      { as: 'Alien', characterId: null, description: 'a tall grey figure', face: alien },
      { as: 'Rover', characterId: null, description: '', face: rover }
    ],
    locations: [{ name: 'Bridge', description: 'a dark starship bridge full of screens', pictures: [bridge] }],
    props: [{ name: 'the mountain bike', description: 'a lime-green full-suspension bike with three dark grey roll bags', pictures: [bike], aliases: 'bicycle, fiets' }],
    settings: { picture }
  })
  const sc = p.scenes[0]
  const add = (shot, after = null) => (p = films.editShot(p.id, sc.id, after, { add: true, camera: 'Medium shot', seconds: 5, ...shot }))
  add({ action: 'Rene stands at the console, turns to the screen, then sits down.', characters: ['Rene', 'Hologram', 'Alien'], speaker: 'Rene', line: 'We are not alone.' })
  add({ action: 'Rene leans on his mountainbike by the console.', characters: ['Rene'] }, p.scenes[0].shots.at(-1).id)
  add({ action: 'The BROKEN screen shows the rover.', characters: ['Rover'] }, p.scenes[0].shots.at(-1).id)
  add({ action: 'Rene looks out of the window.', characters: ['Rene'], prompt: '[Shot 1] {char} looks out, his bicycle against the wall.' }, p.scenes[0].shots.at(-1).id)
  return { films, images, id: p.id, sc: films.get(p.id).scenes[0] }
}

await ok('#118 words in Dutch go into English once and are kept until they change; English costs no call; a failed writer leaves the original words', async () => {
  assert.equal(looksEnglish('Rene stands at the console.'), true)
  assert.equal(looksEnglish('Rene leunt op de fiets bij de console.'), false)
  assert.equal(looksEnglish('NIGHT'), true)
  const { films, images, id } = film([FAM.flux2])
  const DUTCH = [
    ['Rene leunt op de fiets bij de console', 'Rene leans on the bike by the console'],
    ['Rene pakt de fiets', 'Rene picks up the bike'],
    ['een limoengroene fiets met volle vering', 'a lime-green full-suspension bike'],
    ['de fiets', 'the bike']
  ]
  films.askWriter = async (w, { user }) => {
    const { texts } = JSON.parse(user)
    films.asked.push(texts)
    return { english: texts.map((t) => DUTCH.reduce((s, [nl, en]) => s.replace(nl, en), t)) }
  }
  let p = films.update(id, { props: [{ name: 'de fiets', description: 'een limoengroene fiets met volle vering', pictures: [bike] }] })
  const sc = p.scenes[0]
  p = films.editShot(id, sc.id, sc.shots[1].id, { action: 'Rene leunt op de fiets bij de console.' })
  const [one, two] = p.scenes[0].shots
  // English: no call
  await films.sketch(id, { shotIds: [one.id] })
  assert.equal(films.asked.length, 0, 'English words make no writer call')
  // Dutch: one call for the shot and its prop, and the sketch is in English
  await films.sketch(id, { shotIds: [two.id] })
  assert.equal(films.asked.length, 1, 'one call')
  const sent = images.sent.at(-1).prompt
  assert.match(sent, /Rene leans on the bike by the console./)
  assert.match(sent, /The bike looks exactly like image 2./)
  assert.doesNotMatch(sent, /leunt|fiets/)
  p = films.get(id)
  assert.ok(p.scenes[0].shots[1].sketchEn?.key && p.props[0].sketchEn?.key, 'kept on the shot and on the prop')
  assert.equal(p.scenes[0].shots[1].action, 'Rene leunt op de fiets bij de console.', 'the film keeps its own words')
  assert.equal(p.scenes[0].shots[1].prompt, two.prompt, 'and the shot prompt')
  // Redraw every sketch reuses what was kept
  await assert.doesNotReject(films.sketch(id, { redo: true }))
  assert.equal(films.asked.length, 1, 'no new call on Redraw every sketch')
  assert.match(images.sent.findLast((r) => /bike by the console/.test(r.prompt)).prompt, /Rene leans on the bike/)
  // an edit asks again, only for what changed (the prop is still kept)
  films.editShot(id, sc.id, two.id, { action: 'Rene pakt de fiets. Daarna rijdt hij weg.' })
  await films.sketch(id, { shotIds: [two.id] })
  assert.equal(films.asked.length, 2, 'the edited shot is asked again')
  assert.deepEqual(films.asked[1], ['Rene pakt de fiets.', '', 'Night'], 'only its own words: the first moment, staging and time')
  assert.match(images.sent.at(-1).prompt, /Rene picks up the bike./)
  assert.equal(films.get(id).scenes[0].shots[1].sketchEnNote, null)
  // a writer that fails: the sketch is still drawn, from the original words, with a note
  films.askWriter = async () => {
    throw new Error('The local writer isn’t running.')
  }
  films.editShot(id, sc.id, two.id, { action: 'Rene zet de fiets tegen de muur.' })
  await films.sketch(id, { shotIds: [two.id] })
  assert.match(images.sent.at(-1).prompt, /Rene zet de fiets tegen de muur./)
  const after = films.get(id).scenes[0].shots[1]
  assert.ok(after.sketchSet && !after.sketchError, 'drawn anyway')
  assert.equal(after.sketchEnNote, 'Drawn from the original words: they couldn’t be put into English (The local writer isn’t running).')
})

await ok('#118 outfits and a made-up role\'s description go into English too, in the same call, kept on the cast entry', async () => {
  const { films, images, id } = film([FAM.qwen21, FAM.zimage], { picture: 'qwen21' })
  const DUTCH = [
    ['een lange grijze gestalte met lange armen', 'a tall grey figure with long arms'],
    ['een groene regenjas met een capuchon', 'a green raincoat with a hood']
  ]
  films.askWriter = async (w, { user }) => {
    const { texts } = JSON.parse(user)
    films.asked.push(texts)
    return { english: texts.map((t) => DUTCH.reduce((s, [nl, en]) => s.replace(nl, en), t)) }
  }
  const p = films.get(id)
  films.update(id, { cast: p.cast.map((c) => (c.as === 'Alien' ? { ...c, description: 'een lange grijze gestalte met lange armen' } : c.as === 'Rene' ? { ...c, outfit: 'een groene regenjas met een capuchon' } : c)) })
  const one = p.scenes[0].shots[0]
  await films.sketch(id, { shotIds: [one.id] })
  assert.equal(films.asked.length, 1, 'one call for the outfit and the description together')
  const sent = images.sent.at(-1).prompt
  assert.match(sent, /Alien is also in the shot: a tall grey figure with long arms\./, 'the role left out of the pictures, described in English')
  assert.match(sent, /Rene wears a green raincoat with a hood\./)
  assert.doesNotMatch(sent, /gestalte|regenjas/)
  const cast = films.get(id).cast
  assert.ok(cast.find((c) => c.as === 'Alien').sketchEn?.key && cast.find((c) => c.as === 'Rene').sketchEn?.key, 'kept on both cast entries')
  assert.equal(cast.find((c) => c.as === 'Rene').outfit, 'een groene regenjas met een capuchon', 'the cast keeps its own words')
  await films.sketch(id, { shotIds: [one.id] })
  assert.equal(films.asked.length, 1, 'a second sketch reuses them')
  // a changed outfit is asked again
  films.update(id, { cast: films.get(id).cast.map((c) => (c.as === 'Rene' ? { ...c, outfit: 'een groene regenjas met een capuchon en laarzen' } : c)) })
  await films.sketch(id, { shotIds: [one.id] })
  assert.equal(films.asked.length, 2)
  assert.deepEqual(films.asked[1], ['forties, short grey hair', 'een groene regenjas met een capuchon en laarzen'], 'only that cast entry')
})

await ok('#118 a made-up role\'s face is drawn from their description in English (kept from the sketch words)', async () => {
  const { films, images, id } = film([FAM.qwen21, FAM.zimage], { picture: 'qwen21' })
  films.askWriter = async (w, { user }) => {
    const { texts } = JSON.parse(user)
    films.asked.push(texts)
    return { english: texts.map((t) => t.replace('een man van in de veertig met kort grijs haar', 'a man in his forties with short grey hair').replace('een blauwe trui', 'a blue jumper')) }
  }
  // the stand-in never finishes a picture: each face request is failed as soon as it is sent, so nothing waits
  const faceSent = async (n) => {
    for (let i = 0; i < 200 && images.sent.length < n; i++) await new Promise((r) => setTimeout(r, 10))
    const r = images.sent[n - 1]
    Object.assign(images.recs[`set${n}`], { status: 'error', error: 'stand-in' })
    return r
  }
  const p = films.get(id)
  // Rene has no face yet, a Dutch description and outfit
  films.update(id, { cast: p.cast.map((c) => (c.as === 'Rene' ? { ...c, face: null, description: 'een man van in de veertig met kort grijs haar', outfit: 'een blauwe trui' } : c)) })
  const one = p.scenes[0].shots[1]
  const sketching = films.sketch(id, { shotIds: [one.id] }).catch(() => null)
  const face = await faceSent(1)
  assert.equal(face?.mode, 'generate', 'the face is drawn first')
  assert.match(face.prompt, /portrait of Rene: a man in his forties with short grey hair\./)
  assert.match(face.prompt, /Wearing a blue jumper\./)
  assert.doesNotMatch(face.prompt, /veertig|trui/)
  await sketching
  // drawn on its own (Cast and places), it uses the kept English too; changed words go in as they are
  let n = images.sent.length
  let drawing = films.drawFace(id, 'Rene', { again: true }).catch(() => null)
  assert.match((await faceSent(n + 1)).prompt, /a man in his forties with short grey hair/)
  await drawing
  films.update(id, { cast: films.get(id).cast.map((c) => (c.as === 'Rene' ? { ...c, description: 'een vrouw met rood haar' } : c)) })
  n = images.sent.length
  drawing = films.drawFace(id, 'Rene', { again: true }).catch(() => null)
  assert.match((await faceSent(n + 1)).prompt, /een vrouw met rood haar/, 'words that changed since: as they are')
  await drawing
})

await ok('#116 the pictures stay within the model: the place, the speaker first, then props; the rest in words', () => {
  const people = [{ name: 'Hologram', face: 'h' }, { name: 'Alien', face: 'a' }, { name: 'Rene', face: 'r' }]
  const r = sketchRefs({ max: 3, people, things: [{ name: 'bike', file: 'b' }], place: 'p', speaker: 'Rene' })
  assert.deepEqual(r.faces.map((x) => x.name), ['Rene', 'Hologram'], 'the speaker first, then the shot order')
  assert.equal(r.place, 'p')
  assert.deepEqual(r.leftOut.map((x) => x.name), ['Alien'])
  assert.deepEqual(r.things, [], 'no room left for the bike')
  assert.deepEqual(r.thingsLeftOut.map((x) => x.name), ['bike'])
  // room for one picture (Krea 2): a face wins over the place
  const one = sketchRefs({ max: 1, people: [{ name: 'Rene', face: 'r' }], place: 'p' })
  assert.deepEqual([one.faces.length, one.place], [1, null])
  assert.equal(sketchRefs({ max: 1, place: 'p' }).place, 'p', 'with no one in it, the place')
  // MiniMax H3 Image: everything fits
  const big = sketchRefs({ max: 16, people, things: [{ name: 'bike', file: 'b' }], place: 'p', speaker: 'Rene' })
  assert.deepEqual([big.faces.length, big.things.length, !!big.place, big.leftOut.length], [3, 1, true, 0])
})

await ok('#116 a sketch on Qwen Image 2.1 sends 3 pictures at most, names the rest, and goes on past a shot it cannot draw', async () => {
  const { films, images, id } = film([FAM.qwen21, FAM.zimage], { picture: 'qwen21' })
  const made = await films.sketch(id)
  assert.equal(made.length, 3, 'three of the four shots are drawn')
  assert.ok(images.sent.every((r) => r.refs.length <= 3), 'never more than 3 pictures')
  const first = images.sent[0]
  assert.deepEqual(first.refs, [rene, holo, bridge], 'Rene (the speaker), the hologram, then the place')
  assert.match(first.prompt, /Rene is the person in <image1>; Hologram is the person in <image2>; keep their face\./)
  assert.match(first.prompt, /Alien is also in the shot: a tall grey figure\./)
  assert.match(first.prompt, /The place looks like <image3>\./)
  const shots = films.get(id).scenes[0].shots
  assert.deepEqual(shots[0].sketchLeftOut, { names: ['Alien'], family: 'Qwen Image 2.1', max: 3 })
  assert.equal(shots[2].sketchSet, undefined, 'the shot it could not draw has no sketch')
  assert.equal(shots[2].sketchError, 'No picture at C:\\gone.png.')
  assert.ok(shots[3].sketchSet, 'and the shot after it was still drawn')
  // when nothing can be drawn, the reason comes back
  await assert.rejects(films.sketch(id, { shotIds: [shots[2].id] }), /No picture at/)
})

await ok('#118 the sketch names pictures the model\'s way, shows the first moment, each person once, no written words', async () => {
  const { films, images, id } = film([FAM.h3image], { picture: 'h3image' })
  await films.sketch(id, { shotIds: [films.get(id).scenes[0].shots[0].id] })
  const p = images.sent[0].prompt
  assert.match(p, /Rene is the person in <Picture 1>; Hologram is the person in <Picture 2>; Alien is the person in <Picture 3>; keep their face\./)
  assert.match(p, /The place looks like <Picture 4>\./)
  assert.match(p, /Rene stands at the console\./, 'the first moment')
  assert.doesNotMatch(p, /sits down/, 'not the steps after it')
  assert.match(p, /Each person appears once\./)
  assert.match(p, /no written words on screens, signs or paper/)
  // one picture on Qwen Image 2.1 has no number: "the image"
  assert.match(sketchPrompt({ action: 'Rene waits.', faces: ['Rene'], family: 'qwen21' }), /Rene is the person in the image; keep their face\./)
  assert.match(sketchPrompt({ action: 'Rene waits.', faces: ['Rene'], placeRef: true, family: 'flux2' }), /Rene is the person in image 1; .*The place looks like image 2\./)
  assert.equal(firstMoment('Rene pulls the tent flat, clips on the panniers, gets on the bike and rides off.'), 'Rene pulls the tent flat')
  assert.equal(firstMoment('A tall woman, in a red coat, walks in.'), 'A tall woman, in a red coat, walks in.')
  assert.equal(firstMoment('Rene kijkt naar het scherm, daarna loopt hij weg.'), 'Rene kijkt naar het scherm')
  assert.equal(firstMoment('Dr. Smith walks in. He sits.'), 'Dr. Smith walks in.')
})

await ok('#119 props: the head of the name, compounds, other names and the prompt; a shot can add or take one off', async () => {
  const bikeProp = { name: 'the mountain bike', aliases: 'bicycle, fiets' }
  for (const t of ['his mountainbike', 'two bikes', 'Rene op de fiets', 'a bicycle', 'the Mountain-Bike']) assert.ok(propMatches(bikeProp, t), t)
  for (const t of ['a mountain view', 'a biker gang', '']) assert.ok(!propMatches(bikeProp, t), t)
  assert.ok(propMatches({ name: 'the blue bowl' }, 'Tess turns the bowl'), 'the old head-word match still works')
  assert.ok(!propMatches({ name: 'the blue bowl' }, 'a blue sky'), 'a colour alone is not the prop')
  const { films, images, id, sc } = film([FAM.h3image], { picture: 'h3image' })
  const shots = films.get(id).scenes[0].shots
  const p = films.get(id)
  assert.deepEqual(films.propsNamed(p, shots[1]).map((x) => x.name), ['the mountain bike'], '"mountainbike" in the action')
  assert.deepEqual(films.propsNamed(p, shots[3]).map((x) => x.name), ['the mountain bike'], '"bicycle" in the prompt')
  assert.deepEqual(films.propsNamed(p, shots[0]), [])
  // the bike's picture goes into its sketch, said the model's way
  await films.sketch(id, { shotIds: [shots[1].id] })
  assert.deepEqual(images.sent[0].refs, [rene, bike, bridge])
  assert.match(images.sent[0].prompt, /The mountain bike looks exactly like <Picture 2>\./)
  // taken off one shot, added to another
  films.editShot(id, sc.id, shots[1].id, { propsOut: ['the mountain bike'] })
  films.editShot(id, sc.id, shots[0].id, { propsIn: ['the mountain bike'] })
  const q = films.get(id)
  assert.deepEqual(films.propsNamed(q, q.scenes[0].shots[1]), [])
  assert.equal(q.scenes[0].shots[1].sketchStale, true, 'its sketch is marked to redraw')
  assert.deepEqual(films.propsNamed(q, q.scenes[0].shots[0]).map((x) => x.name), ['the mountain bike'])
  assert.deepEqual(shotProps(q.props, q.scenes[0].shots[0]).map((x) => x.name), ['the mountain bike'], 'the window reads the same')
  assert.deepEqual(q.props[0].aliases, ['bicycle', 'fiets'], 'other names are kept as a list')
})

await ok('#117 Redraw every sketch: every shot gets a new one, the plan and prompts stay', async () => {
  const { films, images, id } = film([FAM.flux2])
  await films.sketch(id)
  const before = films.get(id).scenes[0].shots.map((s) => [s.action, s.prompt])
  images.sent.length = 0
  const again = await films.sketch(id, { redo: true })
  assert.equal(again.length, 3, 'every shot it can draw, sketched or not')
  assert.equal(images.sent.length, 3)
  assert.deepEqual(films.get(id).scenes[0].shots.map((s) => [s.action, s.prompt]), before, 'actions and prompts unchanged')
  // without redo, shots with a sketch are left alone: only the one without (which still can't be drawn) is tried
  images.sent.length = 0
  await assert.rejects(films.sketch(id), /No picture at/)
  assert.equal(images.sent.length, 0)
})

await ok('#116 a role that does not speak can be taken out, and no face is drawn for it again', async () => {
  const { films, id } = film([FAM.flux2])
  await films.sketch(id)
  const p = films.leaveOut(id, 'Alien')
  assert.ok(!p.cast.some((c) => c.as === 'Alien'))
  assert.deepEqual(p.scenes[0].shots[0].characters, ['Rene', 'Hologram'])
  assert.equal(p.scenes[0].shots[0].sketchStale, true)
  assert.ok(!films.madeUpRoles(p, p.scenes[0].shots.map((s) => ({ ...s, characters: [...s.characters, 'Alien'] }))).includes('Alien'), 'a re-plan that names them again draws no face')
  assert.throws(() => films.leaveOut(id, 'Rene'), /speaks in the film/)
  // cast again, they are back
  const back = films.update(id, { cast: [...p.cast, { as: 'Alien', characterId: null, description: '', face: null }] })
  assert.deepEqual(back.leftOut, [])
})

await ok('#114 the sketch size follows the model; "Best on this PC" says what it really draws with', async () => {
  assert.equal(IMAGE_FAMILIES.find((f) => f.id === 'qwen21').sketchMp, 1)
  assert.equal(sketchMegapixels(FAM.qwen21), 1)
  assert.equal(sketchMegapixels(FAM.flux2), 0.5)
  const { films, images, id } = film([FAM.qwen21], { picture: 'qwen21' })
  await films.sketch(id)
  assert.ok(images.sent.every((r) => r.megapixels === 1), 'Qwen Image 2.1 sketches at 1 MP')
  const flux = film([FAM.flux2])
  await flux.films.sketch(flux.id)
  assert.ok(flux.images.sent.every((r) => r.megapixels === 0.5))
  // with Z-Image and Qwen Image 2.1 only, "Best on this PC" draws from words with Z-Image; the board says Qwen keeps faces
  const auto = autoPictureModels([FAM.zimage, FAM.qwen21])
  assert.deepEqual([auto.editor, auto.drawer.id], [null, 'zimage'])
  assert.equal(autoPictureModels([FAM.zimage, FAM.flux2]).editor.id, 'flux2')
  assert.deepEqual(faceKeepers([FAM.zimage, FAM.qwen21, FAM.h3image, { ...FAM.h3image, id: 'fal-x', engine: 'fal' }]).map((f) => f.id), ['h3image', 'qwen21'], 'local models that edit, most room first; no paid ones')
  const words = film([FAM.zimage, FAM.qwen21])
  await words.films.sketch(words.id)
  assert.ok(words.images.sent.every((r) => r.mode === 'generate' && r.family === 'zimage' && !r.refs.length))
})

await ok('a sketch the picture model failed keeps its reason on the shot', async () => {
  const { films, images, id } = film([FAM.flux2])
  await films.sketch(id)
  const set = films.get(id).scenes[0].shots[0].sketchSet
  Object.assign(images.recs[set], { status: 'error', error: 'Out of memory.' })
  const p = await films.refreshSketches(films.get(id))
  assert.equal(p.scenes[0].shots[0].sketchError, 'Out of memory.')
  assert.equal(films.get(id).scenes[0].shots[0].sketchSet, null)
})

fs.rmSync(dir, { recursive: true, force: true })
console.log(`\n${passed} of ${passed + failed} passed`)
if (failed) process.exit(1)
