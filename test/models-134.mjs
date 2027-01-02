// Local contract checks only. No provider credentials, uploads or generation.
import assert from 'node:assert/strict'
import { planSeedance, seedanceHfModel, seedanceCliParams, seedanceKeyInput, seedanceKeyQuote, seedanceGraph, NODES } from '../src/service/seedance.js'
import { seedanceFalInput, seedanceFalPrice } from '../src/service/fal.js'
import { planMagi, magiGraph, magiInput, magiCliParams, magiHfModel, magiNode, MAGI25_NODES } from '../src/service/magi.js'
import { videoOptions } from '../src/service/video-options.js'
import { Studio, onHiggsfield } from '../src/service/studio.js'
import { modelWords, laneOf } from '../src/service/queuemath.js'
import { priceGraph } from '../src/service/pricing.js'
import { fillDefaults } from '../src/service/nodeschema.js'

const prompt = 'A paper boat floats downstream.'
const modes = ['text', 'frames', 'reference', 'continue']
function refs(mode) {
  const pictures = mode === 'frames' ? ['a.png', 'b.png'] : mode === 'reference' ? ['ref.png'] : []
  const videos = mode === 'continue' || mode === 'reference' ? ['clip.mp4'] : []
  const audios = mode === 'reference' ? ['sound.wav'] : []
  const media = [...pictures.map(file => ({ kind: 'picture', file })), ...videos.map(file => ({ kind: 'video', file })), ...audios.map(file => ({ kind: 'audio', file }))]
  return { media, urls: { pictures, videos, audios } }
}
const tiers = ['s26_720', 's26_1080', 's26_4k', 's26_flash720', 's26_flash1080']
for (const tier of tiers) for (const mode of modes) {
  const flash = tier.includes('flash')
  const model = flash ? 'Seedance 2.6 Flash' : 'Seedance 2.6'
  const { media, urls } = refs(mode)
  const p = planSeedance({ tier, mode, prompt, media, previews: 1 })
  const resolution = tier.endsWith('720') ? '720p' : tier.endsWith('4k') ? '4k' : '1080p'
  assert.equal(p.resolved.model, model)
  assert.equal(modelWords({ input: { engine: 'seedance', tier } }), model)
  assert.equal(seedanceHfModel(p), flash ? 'seedance_2_6_flash' : 'seedance_2_6')
  const args = seedanceCliParams(p)
  assert.equal(args[args.indexOf('--resolution') + 1], resolution)
  const base = 'bytedance/seedance-2.6/' + (flash ? 'flash/' : '')
  const route = mode === 'text' ? 'text-to-video' : mode === 'frames' ? 'image-to-video' : 'reference-to-video'
  const fal = seedanceFalInput(p, 1, urls)
  const key = seedanceKeyInput(p, urls)
  assert.equal(fal.endpoint, base + route)
  assert.equal(key.endpoint, base + (mode === 'continue' ? 'video-extend' : route))
  assert.equal(key.input.resolution, resolution)
  assert.equal(fal.input.resolution, resolution)
  assert.equal(typeof fal.input.duration, 'string')
  assert.equal(typeof key.input.duration, 'number')
  assert.equal(key.input.seed, undefined)
  if (mode === 'continue') {
    assert.equal(key.input.video_url, 'clip.mp4')
    assert.equal(fal.input.task, 'extension')
  }
  if (mode === 'frames') assert.equal(key.input.end_image_url, 'b.png')
  if (mode === 'reference') assert.deepEqual(key.input.audio_urls, ['sound.wav'])
  assert.ok(seedanceKeyQuote(p).max > 0 && seedanceFalPrice(p, 5).usd > 0)
  const g = seedanceGraph(p, urls, null, 'sample')
  assert.equal(g.take1.inputs.model, model)
  assert.equal(g.take1.inputs['model.resolution'], resolution)
  assert.equal(g.take1.class_type, NODES[mode === 'continue' ? 'reference' : mode])
}
assert.throws(() => planSeedance({ prompt, tier: 's26_flash4k' }), /Unknown Seedance/)
assert.equal(seedanceFalPrice(planSeedance({ prompt, tier: 's26_flash720', previews: 1 })).usd, 1.02)
assert.equal(laneOf({ engine: 'seedance', payer: 'key' }), 'hf-key')
assert.equal(seedanceHfModel(planSeedance({ prompt, tier: '720p' })), 'seedance_2_5')

const schema = { input: { required: { model: ['COMFY_DYNAMICCOMBO_V3', { options: [{ key: 'magi-2.5', inputs: {} }] }] } } }
const comfy = { _info: {}, objectInfo: async cls => cls.startsWith('Magi25') ? { [cls]: schema } : {} }
assert.deepEqual(await videoOptions({ comfy }, { engine: 'magi2', payer: 'comfy', mode: 'frames' }), ['2.5'])
assert.deepEqual(await videoOptions({ higgsfieldPlan: () => ({ videoModels: async () => ['seedance_2_6_flash'] }) }, { engine: 'seedance', payer: 'plan', mode: 'text' }), tiers.slice(3))
assert.deepEqual(await videoOptions({}, { engine: 'magi2', payer: 'fal', mode: 'text' }), [])
assert.throws(() => planMagi({ prompt, payer: 'fal', magiVersion: '2.5' }), /provider/)
assert.equal(magiHfModel(planMagi({ prompt })), 'magi_2')
for (const mode of modes.slice(0, 3)) {
  const { media, urls } = refs(mode)
  const p = planMagi({ prompt: mode === 'reference' ? '@image1 floats' : prompt, mode, media, payer: 'comfy', magiVersion: '2.5' })
  assert.equal(magiNode(p), MAGI25_NODES[mode])
  assert.equal(magiHfModel(p), 'magi_2_5')
  assert.equal(magiCliParams(p).includes('omni_reference'), mode !== 'text')
  assert.ok(p.endpoint.startsWith('sand/magi-2.5/'))
  assert.equal(magiInput(p, 1, urls).resolution, '1080p')
  const badge = { engine: 'jsonata', depends_on: { widgets: [{ name: 'model.duration', type: 'INT' }], input_groups: ['model.reference_videos'] },
    expr: '{"type":"usd","usd":0.1144*$lookup(widgets,"model.duration") + 0.1*$lookup(inputGroups,"model.reference_videos")}' }
  const info = { [magiNode(p)]: { ...schema, api_node: true, price_badge: badge } }
  const g = magiGraph(p, urls, info, 'test', fillDefaults)
  assert.equal(g.take1.inputs.model, 'magi-2.5')
  assert.equal(g.take1.inputs['model.duration'], 5)
  if (mode === 'reference') {
    assert.deepEqual(g.take1.inputs['model.reference_videos.video_1'], ['vid1', 0])
    assert.equal(g.take1.inputs['model.prompt'], '@Image1 floats')
  }
  if (mode === 'frames') assert.deepEqual(g.take1.inputs['model.last_frame'], ['img2', 0])
  const price = await priceGraph(g, info)
  assert.equal(price.max, mode === 'reference' ? 0.672 : 0.572)
}
const submitted = []
const studio = Object.assign(Object.create(Studio.prototype), {
  characters: () => [], cast: { members: () => [] }, higgsfieldKey: () => 'fixture',
  higgsfield: () => ({ submit: async (endpoint, input) => { submitted.push({ endpoint, input }); return 'test-request' } }),
  higgsfieldPlan: () => ({ cost: async (params, id) => id === 'magi_2_5' ? 12.5 : 7.5,
    create: async (params, id) => { submitted.push({ id }); return 'test-request' } }),
  createProject: () => ({ id: 'test', name: 'demo', jobs: [] }), recordJob: job => job
})
for (const model of [{engine:'magi2',magiVersion:'2.5'}, {engine:'seedance',tier:'s26_flash1080'}]) {
  for (const payer of ['plan', 'key']) {
    const request = { ...model, payer, prompt, previews: 1 }
    const before = submitted.length
    const price = await studio.priceRender(request)
    assert.ok(price.paid && (payer === 'key' ? price.max > 0 : price.credits > 0))
    const k = payer === 'key' ? 'approvedUsd' : 'approvedCredits'
    const amount = payer === 'key' ? price.max : price.credits
    const send = total => studio.generatePreviews({ ...request, spend: { [k]: total } })
    await assert.rejects(send(amount - 0.01), e => e.code === 'spend_not_approved')
    assert.equal(submitted.length, before)
    const job = await send(amount)
    assert.equal(submitted.length, before + 1)
    assert.equal(onHiggsfield(job), true)
    assert.equal(job.plan.resolved.model, price.model)
    assert.equal(job.plan.takes[0].requestId, 'test-request')
  }
}
console.log('PASS provider discovery, legacy routes, MAGI-2.5, 20 Seedance combinations, mock submissions and spend guards')


// Regression coverage for paid input checks, including implicitly added references.
import { draftDeadline, checkDraft } from '../src/service/seedance.js'
const files = (kind,n) => Array.from({length:n},(_,i)=>({kind,file:kind+i}))
const baseFlash = {prompt,tier:'s26_flash720',mode:'reference'}
for(const payer of ['comfy','fal','plan','key']) {
  for(const [kind,n] of [['picture',10],['video',5],['audio',5]]) {
    if(payer==='plan' && kind!=='picture') continue
    const q = {...baseFlash,payer,media:files(kind,n)}
    assert.doesNotThrow(()=>planSeedance(q))
    assert.throws(()=>planSeedance({...q,media:files(kind,n+1)}),/at most/)
    assert.doesNotThrow(()=>planSeedance({...q,tier:'s26_720',media:files(kind,n+1)}))
  }
}
for(const payer of ['comfy','fal','plan','key']) {
  const media=files('picture',12)
  const q={...baseFlash,payer,media}
  assert.throws(()=>planSeedance(q),/at most 10/)
  assert.equal(planSeedance({...q,tier:'s26_720'}).refs.pictures.length,12)
  assert.equal(media.length,12)
  for(const [kind,n] of [['picture',30],['video',10],['audio',10]]) {
    const full={...q,tier:'s26_720',media:files(kind,n)}
    assert.doesNotThrow(()=>planSeedance(full))
    assert.throws(()=>planSeedance({...full,media:files(kind,n+1)}),/at most/)
  }
}
assert.throws(()=>planSeedance({...baseFlash,character:'test',media:files('picture',10)},[{id:'test',name:'Pia'}],{face:'extra.png'}),/at most 10/)
assert.throws(()=>planSeedance({...baseFlash,voiceLine:'line.wav',media:files('audio',5)}),/at most 5/)
assert.throws(()=>planSeedance({...baseFlash,mode:'continue',payer:'plan',media:[...files('picture',1),...files('video',1)]}),/only sends/)
assert.ok(seedanceCliParams(planSeedance({...baseFlash,mode:'frames',payer:'plan',media:files('picture',2)})).includes('omni_reference'))
for(const payer of ['comfy','fal']) {
 const job={createdAt:'2027-01-01T00:00:00Z',plan:{payer,resolved:{draft:true}}}
 const date=Date.parse(job.createdAt)+(payer==='fal'?14:7)*86400000
 assert.equal(draftDeadline(job),date)
 checkDraft(job,date-1)
 assert.throws(()=>checkDraft(job,date),/expired/)
}
console.log('PASS reference limits, Continue, frame mode and draft expiration')
