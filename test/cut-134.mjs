// No network calls, provider submissions or user media.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import binaries from 'ffmpeg-ffprobe-static'
import { Edits } from '../src/service/edits.js'
import { gains, matchLevels, paintRGB, unstableFrames } from '../src/service/cutmatch.js'
import { Studio } from '../src/service/studio.js'
import { finalGraph, planSeedance, tiersIn, NODES } from '../src/service/seedance.js'
import { videoOptions } from '../src/service/video-options.js'
import { priceGraph } from '../src/service/pricing.js'
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'iv-cut-'))
const edits=new Edits({dataDir:dir,ffmpeg:binaries.ffmpegPath,ffprobe:binaries.ffprobePath})
const items=[]
for (const color of ['0x998077','0x778899']) {
 const file=path.join(dir,color+'.mp4')
 await edits.run(['-v','error','-f','lavfi','-i','color=c='+color+':s=640x360:r=24:d=2','-f','lavfi','-i','sine=frequency=330:duration=2','-c:v','libx264','-c:a','aac',file])
 items.push({file})
}
const e=await edits.fromFiles('Colour test',items)
e.settings.format='720p'
const [a,b]=await Promise.all(items.map(i=>edits.sampleCut(i.file,0,2)))
const rgb=gains(matchLevels(b.rgb,a.rgb))
assert.ok(rgb[0]>rgb[2])
assert.equal(a.skip,0)
assert.equal(unstableFrames([80,160,90,...Array(12).fill(122)].map(x=>[x])),3)
assert.equal(unstableFrames(Array.from({length:15},(_,i)=>[12*i])),0)
const pixel=new Uint8ClampedArray([...b.rgb,255])
paintRGB(pixel,rgb)
e.clips[1].grade={rgb}
const out=path.join(dir,'matched.mp4')
await edits.run(edits.exportArgs(e,out,dir).args)
const match=await edits.sampleCut(out,2,2)
assert.ok(match.hasAudio)
assert.ok(match.rgb.every((x,i)=>Math.abs(x-pixel[i])<6),JSON.stringify({pixel,match:match.rgb}))
assert.ok(Math.abs((await edits.probe(out)).duration-4)<0.1)
console.log('PASS export, preview and audio',Array.from(pixel),match.rgb)
const info={[NODES.final]:{api_node:true,input:{optional:{resolution:['COMBO',{options:['1080p','4k']}]}},price_badge:{engine:'jsonata',depends_on:{widgets:[{name:'resolution',type:'COMBO'}]},expr:'{"type":"usd","usd":widgets.resolution="4k"?5:2}'}}}
const source={id:'j',kind:'previews',createdAt:new Date().toISOString(),outputs:[{kind:'preview',candidate:1,draftTaskId:'abc'}],plan:planSeedance({prompt:'x',payer:'comfy',tier:'draft',previews:1})}
const studio={getJob:()=>source,comfy:{_info:info},seedanceFinishPlan:Studio.prototype.seedanceFinishPlan}
const quote=await Studio.prototype.priceFinish.call(studio,{jobId:'j',draftResolution:'4k'})
assert.ok(quote.can4k && quote.max===5)
assert.equal(studio.seedanceFinishPlan(source,{way:'seedance',draftResolution:'4k'}).height,2160)
assert.throws(()=>finalGraph('abc',{},'name','4k'),/Update/)
assert.equal(finalGraph('abc',info,'name','4k').final.inputs.resolution,'4k')
assert.throws(()=>planSeedance({prompt:'x',tier:'s26_flash480',payer:'key'}),/480p/)
const options=values=>tiersIn({[NODES.text]:{input:{required:{model:['COMBO',{options:[{key:'Seedance 2.6 Flash',inputs:{required:{resolution:['COMBO',{options:values}]}}}]}]}}}})
assert.deepEqual(options(['480p']),['s26_flash480'])
assert.ok(!options(['720p']).includes('s26_flash480'))
assert.ok(!(await videoOptions({}, {payer:'key',engine:'seedance',mode:'text'})).includes('s26_flash480'))
console.log('PASS capability checks and draft cost')

import { planPreviews, planFinish, applyPatch } from '../src/service/plan.js'
import { buildPrompt, checkPrompt } from '../src/service/graph.js'
const template=JSON.parse(fs.readFileSync('resources/workflows/iv_studio_api.json'))
const meta=JSON.parse(fs.readFileSync('resources/workflows/iv_studio_api.groups.json'))
const carry={character:'none',mode:'continue',continueRefs:true,continueFull:true,prompt:'Someone returns.',media:['video','picture','picture','audio'].map((kind,i)=>({kind,file:i+'.dat'}))}
const preview=planPreviews(carry,[])
for(const p of [preview,planFinish(preview,{candidate:1})]){
 const g=applyPatch(buildPrompt(template,meta,p.groups,p.values),p.patch)
 assert.deepEqual(checkPrompt(g),[])
 assert.equal(JSON.parse(g[602].inputs.media_state).length,1)
 assert.equal(g[611].class_type,'MiniMaxH3ReferenceToVideo')
 assert.deepEqual(g[611].inputs['ref_audios.ref_audio_0'],['681',15])
 assert.deepEqual(g[611].inputs['ref_images.ref_image_1'],['681',1])
 assert.deepEqual(g[612].inputs.positive,['611',0])
 assert.equal(g[611].inputs.last_frame,undefined)
}
// Keyframe audio plus separate voice samples causes incompatible row counts
// in some H3 Multishot packs. Keep the motion guide and the original soundtrack.
const graphOf=p=>applyPatch(buildPrompt(template,meta,p.groups,p.values),p.patch)
assert.deepEqual(graphOf(preview)[617].inputs.audio1,['616',0])
assert.deepEqual(graphOf(preview)[682].inputs.audio1,['41',0])
const guide=graphOf(preview)[612].inputs
assert.deepEqual(guide.image,['607',0])
assert.equal(guide.audio,undefined)
assert.equal(guide.audio_vae,undefined)
const noVoice=planPreviews({...carry,media:carry.media.slice(0,3)},[])
assert.deepEqual(graphOf(noVoice)[612].inputs.audio,['610',0])
const normal=planPreviews({...carry,continueRefs:false,media:carry.media.slice(0,1)},[])
assert.deepEqual(graphOf(normal)[612].inputs.audio,['610',0])
for(const [continueFinish,candidate,join,ref] of [['single',1,617,'41'],['single',2,617,'117'],['single',3,617,'127'],['full',1,633,'814']]){
 const p=planPreviews({...carry,previews:3,overlapFrames:22},[])
 const g=graphOf(planFinish(p,{candidate,continueFinish}))
 assert.deepEqual(checkPrompt(g),[])
 assert.deepEqual(g[join].inputs.audio1,['616',0])
 const mix=join===633?'683':'682'
 assert.deepEqual(g[join].inputs.audio2,[mix,0])
 assert.equal(g[mix].class_type,'AudioMerge')
 assert.equal(g[mix].inputs.merge_method,'add')
 assert.deepEqual(g[mix].inputs.audio2,['610',0])
 assert.deepEqual(g[mix].inputs.audio1,[ref,0])
}
assert.throws(()=>planPreviews({...carry,media:carry.media.slice(0,1)},[]),/1–9/)
console.log('PASS Continue beta preview and finish graphs')

import { seedanceKeyInput, seedanceCliParams } from '../src/service/seedance.js'
import { magiInput, magiCliParams, planMagi } from '../src/service/magi.js'
import { seedanceFalInput } from '../src/service/fal.js'
import { validateSeedanceMedia } from '../src/service/studio.js'
for (const mode of ['edit','continue']) {
 const clip={mode,prompt:'Change the scene.',media:[{kind:'video',file:'source.mp4'}],tier:'s26_flash720',magiVersion:'2.5',seconds:5}
 const urls={pictures:[],videos:['source.mp4'],audios:[]}
 const sd=planSeedance({...clip,payer:'key'})
 const mg=planMagi({...clip,payer:'key'})
 assert.equal(seedanceKeyInput(sd,urls).input.video_url,urls.videos[0])
 assert.deepEqual(magiInput(mg,1,urls).video_urls,urls.videos)
 for(const args of [seedanceCliParams(planSeedance({...clip,payer:'plan'})),magiCliParams(planMagi({...clip,payer:'plan'}))]){
   assert.ok(args.includes(mode==='edit'?'video_edit':'video_extension'))
   assert.ok(args.includes('source.mp4'))
 }
 const input=seedanceFalInput(planSeedance({...clip,payer:'fal'}),1,urls).input
 assert.equal(input.task,mode==='edit'?'editing':'extension')
 assert.deepEqual(input.video_urls,urls.videos)
 assert.throws(()=>planMagi({...clip,payer:'comfy'}),/Higgsfield/)
 assert.throws(()=>planSeedance({...clip,media:[]}))
 await assert.rejects(()=>validateSeedanceMedia(sd),/Missing reference/)
}
const bad=path.join(dir,'fake.mov')
fs.writeFileSync(bad,'bad')
const videoRequest=file=>({mode:'edit',engine:'seedance',tier:'s26_flash720',payer:'fal',prompt:'Change scene',media:[{kind:'video',file}]})
const offline={withAnime:x=>x}
await assert.rejects(()=>Studio.prototype.priceRender.call(offline,videoRequest(items[0].file)),/4–30/)
await assert.rejects(()=>Studio.prototype.priceRender.call(offline,videoRequest(bad)))
console.log('PASS edits and extensions, invalid clip guards')

import {resolveMentions} from '../src/service/cast.js'
const named=resolveMentions({...carry,media:carry.media.slice(0,1),prompt:'@jane returns to @park.'},[
 {kind:'person',name:'Jane',handle:'jane',picture:'jane.png'},
 {kind:'place',name:'Park',handle:'park',picture:'park.jpg'}
])
assert.equal(named.request.mode,'continue')
assert.deepEqual(named.request.media.map(m=>m.kind),['video','picture','picture'])
assert.equal(planPreviews(named.request,[]).resolved.model,'ref2va')
assert.match(named.request.prompt,/<Picture 2>/)
console.log('PASS named cast and places keep the Continue guide')

import { streamGraph, streamMovie, streamPlan } from '../src/service/continue-stream.js'
import { retryRequest } from '../src/service/studio.js'
import { probe } from '../src/service/media.js'
const spoken={...carry,seconds:4,overlapFrames:22,prompt:'She says <d>[English] Bring the green hat.</d> He nods.'}
const guided=planPreviews(spoken,[])
assert.match(guided.values[87],/silent reaction/)
assert.equal(guided.request.prompt,spoken.prompt)
assert.equal(guided.values[87].split('Bring the green hat.').length,2)
for(const req of [{...spoken,timeDialogue:false},{...spoken,prompt:'At 2s '+spoken.prompt},{...spoken,prompt:spoken.prompt+' <d>Yes.</d>'}]){
 assert.equal(planPreviews(req,[]).values[87],req.prompt)
}
assert.equal(retryRequest({kind:'previews',plan:{...guided,asked:spoken}}).continueRefs,true)
for(const candidate of [1,2,3])for(const way of ['full','single']){
 const p=planFinish(planPreviews({...spoken,previews:3},[]),{candidate,enhancer:'none',continueFinish:way,audio:'preview'})
 const save=['42','118','128'][candidate-1]
 const g=streamGraph(graphOf(p),p,save)
 assert.deepEqual(checkPrompt(g),[])
 for(const id of [619,630,632,50,703])assert.ok(!g[id])
 assert.deepEqual(way==='full'?g[30].inputs.images:g[701].inputs.filenames,[way==='full'?'28':save,0])
}
const one=planFinish(guided,{enhancer:'none'})
const movie={...guided,asked:{media:[{kind:'video',file:items[0].file}]}}
assert.equal(await streamPlan(movie,planFinish(guided,{enhancer:'dlss'}),binaries.ffprobePath),null)
const io={ffmpeg:binaries.ffmpegPath,ffprobe:binaries.ffprobePath}
const jobJoin=await streamPlan(movie,one,io.ffprobe)
assert.equal(jobJoin.prefix,26)
const parts=path.join(dir,'H3','parts')
fs.mkdirSync(parts,{recursive:true})
const part=path.join(parts,'take.mp4')
fs.copyFileSync(items[1].file,part)
await assert.rejects(()=>streamMovie({...io,part,join:jobJoin}),/frame count/)
const joined=await streamMovie({...io,part,join:{...jobJoin,frames:48}})
assert.ok(Math.abs((await probe(io.ffprobe,joined)).duration-74/24)<0.05)
await assert.rejects(()=>streamMovie({...io,part,join:{...jobJoin,size:0}}),/source video changed/)
console.log('PASS time a short line and stream a verified 24 fps continuation')

import { scriptWindow, dialogueWindow } from '../src/service/continue-stream.js'
const tagged = '<d>[English] Shall we walk home?</d>'
const heard = (text) => text.split(' ').map((word,i)=>({text:word,timestamp:[i*.3,i*.3+.25]}))
for (const text of ['Go now', 'Shall we walk', 'Shall we walk home? Shall we walk home?']) {
  assert.equal(scriptWindow(tagged,heard(text),4),null)
}
assert.equal(scriptWindow(tagged+tagged,heard('Shall we walk home'),4),null)
assert.equal(scriptWindow(tagged.replace('English','French'),heard('Shall we walk home'),4),null)
assert.ok(scriptWindow(tagged,heard('Shall we walk home.'),1.2).clean)
const late=heard('Shall we walk home.').map(c=>({...c,timestamp:c.timestamp.map(t=>t+3)}))
const only=scriptWindow(tagged,late,4.2)
assert.ok(only.from>2.8 && only.from<3 && only.to===4.2)
assert.ok(scriptWindow(tagged,heard('Shall we walk home.'),4).to<1.3)
const smeared = heard('Shall we walk home?')
;[[0,2.02],[2.02,3.82],[3.82,4.06],[4.06,4.42]].forEach((time,i)=>{smeared[i].timestamp=time})
assert.equal(scriptWindow(tagged,smeared,4.45),null)
late[0].timestamp=[null,3.25]
assert.equal(scriptWindow(tagged,late,4.2),null)
const middle=scriptWindow(tagged,heard('Before Shall we walk home? After'),2)
assert.ok(middle.from>.24 && middle.from<.31 && middle.to>1.44 && middle.to<1.51)
// A quiet final consonant followed by a pause should survive. Never extend
// into the next voiced syllable, or past missing or silent audio.
const ending=Buffer.alloc(2*16000*4)
const tailCut=()=>scriptWindow(tagged,heard('Before Shall we walk home? After'),2,ending).to
const tone=(start,end,volume)=>{
  for(let n=Math.round(start*16000);n<Math.round(end*16000);n++)ending.writeFloatLE(volume,n*4)
}
assert.equal(tailCut(),middle.to)
tone(1.31,1.44,.3)
tone(1.51,1.6,.05)
assert.equal(tailCut(),middle.to+.25)
tone(1.66,1.70,.05)
assert.equal(tailCut(),middle.to)
tone(1.66,1.70,0)
tone(1.52,1.55,.2)
assert.equal(tailCut(),middle.to)
assert.equal(scriptWindow(tagged,heard('Before Shall we walk home? After'),2,ending.subarray(0,100)).to,middle.to)
const missing=heard('Before Shall we walk home? After')
missing[1].timestamp=[null,.5]
assert.equal(scriptWindow(tagged,missing,2),null)
assert.match((await dialogueWindow({...io,part,prompt:tagged,frames:48,dataDir:dir,resourcesDir:dir})).message,/full soundtrack was kept/)
const gated=await streamMovie({...io,part,join:{...jobJoin,frames:48,mix:false},window:middle})
const {execFileSync}=await import('node:child_process')
const level=(start)=>{
 const buf=execFileSync(io.ffmpeg,['-v','error','-ss',String(start),'-t','0.08','-i',gated,'-ac','1','-ar','16000','-f','s16le','-'],{windowsHide:true})
 let peak=0
 for(let i=0;i<buf.length-1;i+=2)peak=Math.max(peak,Math.abs(buf.readInt16LE(i)))
 return peak
}
assert.ok(level(.2)>500 && level(1.18)<40 && level(1.7)>500 && level(2.88)<40)
console.log('PASS preserve original sound, matched English line, no ambiguous or missing-word cuts')

import { dialogueReady } from '../src/service/continue-stream.js'
let waits = 0
assert.ok(await dialogueReady(() => (waits < 3 ? 9 : 11) * 1024 ** 3, async () => { waits++ }))
assert.equal(waits, 3)
waits = 0
assert.equal(await dialogueReady(() => 0, async () => { waits++ }), false)
assert.equal(waits, 20)
console.log('PASS wait for released memory and keep a bounded low-memory fallback')
