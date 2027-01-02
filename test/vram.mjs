import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import { memoryLaunch, memoryBudget } from '../src/service/vram.js'
import { readSettings, writeSettings } from '../src/service/paths.js'
import { portOf } from '../src/service/comfylauncher.js'
import { parseGpus } from '../src/service/gpustat.js'
assert.equal(portOf('"main.py" "--port" "18441"'),18441)
const gpu = (gb, free = gb - 1, index = 0) => ({ name:'GPU '+gb, total:gb*1024**3, free:free*1024**3, index })
for (const [size, reserve] of [[4,1.5],[6,2],[8,2.5],[10,3.5],[12,4],[16,5.5],[20,6.5],[24,8],[32,8],[48,8],[80,8]]) {
  assert.equal(memoryBudget(gpu(size)).reserve,reserve)
}
assert.equal(memoryBudget(gpu(24,9)).reserve,4.5)
for(const value of [null,{},gpu(0),gpu(24,-1),gpu(24,25),gpu(Infinity),gpu(NaN)])assert.equal(memoryBudget(value),null)
const root=fs.mkdtempSync(path.join(os.tmpdir(),"Studio's GPU test "))
const file=path.join(root,'run_nvidia_gpu.bat')
const main=path.join(root,'ComfyUI','main.py')
const flags=path.join(root,'ComfyUI','comfy','cli_args.py')
const cli='--reserve-vram --disable-pinned-memory --disable-smart-memory --disable-dynamic-vram'
const local={comfyUrl:'http://localhost:8188'}
const gpus=parseGpus('0, NVIDIA GeForce RTX 4090, 24564, 3204, 21360')
const run=(settings={},cards=gpus,opts={},src=file)=>memoryLaunch(src,{...local,...settings},{read:async()=>cards},{env:{},platform:'win32',...opts})
const cmd='.\\python_embeded\\python.exe -s ComfyUI\\main.py --windows-standalone-build'
const bat=extra=>fs.writeFileSync(file,cmd+' '+extra)
try{
  fs.mkdirSync(path.dirname(flags),{recursive:true})
  fs.mkdirSync(path.join(root,'python_embeded'))
  for(const f of [main,path.join(root,'python_embeded','python.exe')])fs.writeFileSync(f,'')
  fs.writeFileSync(flags,cli)
  const original=['@echo off','chcp 65001 >nul','cd /d %~dp0','set PYTHONUTF8=1','set PYTHONIOENCODING=utf-8',cmd+' --disable-dynamic-vram --reserve-vram 4 --disable-pinned-memory --input-directory "D:\\Media folder" --async-offload 1','pause'].join('\r\n')
  fs.writeFileSync(file,original)
  const result=await run({},gpus,{readLink:()=>({target:file,args:'',cwd:root})},'short.lnk')
  assert.equal(result.budget.reserve,8)
  assert.deepEqual(result.plan.args.slice(0,2),['-s',main])
  assert.equal(result.plan.env.PYTHONUTF8,'1')
  const args=result.plan.args
  for(const flag of cli.split(' '))assert.equal(args.filter(a=>a===flag).length,1)
  assert.equal(args[args.indexOf('--reserve-vram')+1],'8')
  assert.equal(args[args.indexOf('--input-directory')+1],'D:\\Media folder')
  assert.equal(args[args.indexOf('--async-offload')+1],'1')
  assert.equal(fs.readFileSync(file,'utf8'),original)
  assert.equal((await run({},gpus,{readLink:()=>({target:file,args:'--cpu'})},'other.lnk')).reason,'launcher')
  assert.equal((await run({autoVram:false})).reason,'off')
  for(const settings of [{target:'cloud'},{comfyUrl:'https://example.invalid'}])assert.equal((await run(settings)).reason,'external')
  assert.equal((await run({},null)).reason,'gpu')
  assert.equal((await run({},[gpu(8),gpu(24,20,1)])).reason,'gpu')
  assert.equal((await run({},[gpu(24,0.3)])).reason,'busy')
  assert.equal((await run({},gpus,{platform:'darwin'},main)).reason,'external')
  assert.equal((await run({},gpus,{platform:'linux'},main)).budget.reserve,8)
  for(const extra of ['--cpu','--fast-disk','--vram-headroom 5','--oneapi-device-selector gpu','--lowvram','--reserve-vram 0','--gpu-only','--directml 0','--reserve-vram abc','--reserve-vram 2 --reserve-vram 4','--enable-dynamic-vram']){
    bat(extra)
    assert.equal((await run()).reason,'custom',extra)
  }
  bat('--reserve-vram=10')
  assert.equal((await run()).budget.reserve,10)
  for(const script of ['call setup.cmd\n'+cmd,cmd+' %*',cmd+' && pause',cmd+'\n'+cmd,'set CUDA_VISIBLE_DEVICES=1\n'+cmd]){
    fs.writeFileSync(file,script)
    assert.equal((await run()).reason,'launcher',script)
  }
  bat('--cuda-device 1')
  const cards=[gpu(8),gpu(24,20,1)]
  assert.equal((await run({},cards)).reason,'gpu')
  assert.equal((await run({},cards,{env:{CUDA_DEVICE_ORDER:'PCI_BUS_ID'}})).budget.reserve,8)
  bat('--disable-auto-launch')
  assert.equal((await run({},[gpu(8),gpu(24,20,1)],{env:{CUDA_VISIBLE_DEVICES:'0',CUDA_DEVICE_ORDER:'PCI_BUS_ID'}})).budget.reserve,2.5)
  assert.equal((await run({},[gpu(48)])).plan.args.includes('--disable-smart-memory'),false)
  fs.writeFileSync(flags,cli+'\nparser.add_argument("--async-offload", nargs="?", type=int)')
  const opts=(await run()).plan.args
  assert.equal(opts[opts.indexOf('--async-offload')+1],'1')
  bat('--disable-async-offload')
  assert.equal((await run()).plan.args.includes('--async-offload'),false)
  fs.writeFileSync(flags,'--reserve-vram')
  assert.deepEqual((await run()).plan.args.slice(-2),['--reserve-vram','8'])
  fs.writeFileSync(flags,'')
  assert.equal((await run()).reason,'unsupported')
  // RAM and GPU sizing are independent. Re-read available memory for every start.
  const GiB=1024**3
  const host=(total,free)=>({total:total*GiB,free:free*GiB})
  const system=(total,free)=>({readRam:()=>host(total,free)})
  const ramCli=cli+'\ncache_group.add_argument("--cache-ram", nargs="*", type=float)'
  fs.writeFileSync(flags,ramCli)
  // A launcher that delegates to another portable profile. A blank line
  // after Python must not disable both automatic memory settings.
  const wrapper=path.join(root,'wrapper.bat')
  fs.writeFileSync(wrapper,'@echo off\r\ntitle ComfyUI\r\ncall "'+file+'"\r\n')
  fs.writeFileSync(file,original+'\r\necho.\r\necho ComfyUI stopped.\r\npause')
  const nested=await run({},gpus,system(64,48),wrapper)
  assert.equal(nested.ram.reserve,8)
  assert.equal(nested.budget.reserve,8)
  assert.equal(nested.plan.args[nested.plan.args.indexOf('--input-directory')+1],'D:\\Media folder')
  for(const unsafe of ['echo. && call setup.cmd','echo.other','echo. > log.txt']){
    fs.writeFileSync(file,original+'\r\n'+unsafe)
    assert.equal((await run({},gpus,system(64,48),wrapper)).reason,'launcher')
  }
  bat('--reserve-vram 4')
  for(const [total,free,reserve,resident] of [
    [8,6,2,undefined],[16,12,2,8],[32,25,4,17],[64,47.2,8,31],[64,43.4,8,27],
    [64,12,4,8],[64,5,1.5,undefined],[128,100,16,72],[256,160,16,132]
  ]) {
    const {plan,budget,ram}=await run({},gpus,system(total,free))
    assert.equal(budget.reserve,8)
    assert.equal(ram.reserve,reserve)
    assert.equal(ram.resident,resident)
    assert.equal(plan.maxResidentBytes,resident && resident*GiB)
    assert.equal(plan.args.filter(a=>a==='--cache-ram').length,1)
    assert.equal(plan.args[plan.args.indexOf('--cache-ram')+1],String(reserve))
    assert.equal(plan.args.filter(a=>a==='--disable-pinned-memory').length,1)
  }
  const ample=system(64,48)
  const small=await run({},gpus,system(64,2.9))
  assert.equal(small.ramReason,'busy')
  assert.equal(small.plan.args.includes('--cache-ram'),false)
  assert.equal(small.plan.maxResidentBytes,undefined)
  for(const opts of [system(0,0),system(64,-1),system(8,9),system(NaN,1),system(32,Infinity),{readRam:()=>{throw Error('no stats')}}]){
    const r=await run({},gpus,opts)
    assert.equal(r.ramReason,'unavailable')
    assert.equal(r.budget.reserve,8)
    assert.ok(!r.plan.maxResidentBytes && !r.plan.args.includes('--cache-ram'))
  }
  const ramOnly=await run({autoVram:false},gpus,ample)
  assert.equal(ramOnly.ram.reserve,8)
  assert.equal(ramOnly.ram.resident,40)
  assert.equal((await run({},[gpu(8)],ample)).ram.transfer,4)
  assert.equal(ramOnly.plan.args[ramOnly.plan.args.indexOf('--reserve-vram')+1],'4')
  assert.equal(ramOnly.plan.args.includes('--disable-smart-memory'),false)
  const vramOnly=await run({autoRam:false},gpus,ample)
  assert.equal(vramOnly.budget.reserve,8)
  assert.equal(vramOnly.plan.maxResidentBytes,undefined)
  assert.equal(vramOnly.plan.args.includes('--cache-ram'),false)
  assert.equal((await run({autoRam:false,autoVram:false},gpus,ample)).plan,undefined)
  assert.equal((await run({},null,ample)).ram.reserve,8)
  const linux=await run({},gpus,{...ample,platform:'linux'},main)
  assert.equal(linux.ram.reserve,8)
  assert.equal(linux.plan.maxResidentBytes,undefined)
  for(const settings of [{target:'cloud'},{comfyUrl:'https://example.invalid'}])assert.equal((await run(settings,gpus,ample)).plan,undefined)
  for(const extra of ['--cache-none','--cache-classic','--cache-lru 2','--cache-ram','--cache-ram 3 12','--cache-ram=7','--disable-mmap','--high-ram']){
    bat(extra)
    const r=await run({},gpus,ample)
    assert.equal(r.ramReason,'custom',extra)
    assert.equal(r.plan.maxResidentBytes,undefined)
    assert.equal(r.plan.args.join(' ').includes(extra),true)
    assert.equal(r.plan.args.filter(a=>a.startsWith('--cache-ram')).length,Number(extra.startsWith('--cache-ram')))
  }
  bat('--disable-pinned-memory')
  fs.writeFileSync(flags,ramCli + '\ncache_group.add_argument("--cache-none", action="store_true")')
  const constrained=await run({},gpus,system(64,43.4))
  assert.equal(constrained.ram.cache,'none')
  assert.equal(constrained.ram.resident,27)
  assert.equal(constrained.plan.args.filter(a=>a==='--cache-none').length,1)
  assert.ok(!constrained.plan.args.includes('--cache-ram'))
  for(const res of [await run({},gpus,system(128,64)),await run({},gpus,{...ample,platform:'linux'},main),
    await run({freeAfterRender:false},gpus,ample),await run({autoVram:false},gpus,ample)]) {
    assert.ok(!res.plan.args.includes('--cache-none'))
    assert.ok(res.plan.args.includes('--cache-ram'))
  }
  assert.ok(!(await run({autoRam:false},gpus,ample)).plan.args.includes('--cache-none'))
  assert.equal((await run({},gpus,system(128,63.9))).ram.cache,'none')
  for(const extra of ['--cache-none','--cache-ram 4','--cache-lru 1','--cache-classic']){
    bat(extra)
    const custom=await run({},gpus,ample)
    assert.equal(custom.ramReason,'custom')
    assert.equal(custom.plan.args.filter(arg=>arg.startsWith('--cache-')).length,1)
    assert.ok(custom.plan.args.join(' ').includes(extra))
  }
  bat('--disable-pinned-memory')
  fs.writeFileSync(flags,ramCli.replace('type=float','type=int'))
  assert.equal((await run({},gpus,system(16,5))).ram.reserve,1)
  fs.writeFileSync(flags,cli)
  assert.equal((await run({},gpus,ample)).ramReason,'unsupported')
  assert.equal(readSettings(root).autoRam,true)
  writeSettings({autoRam:false},root)
  assert.equal(readSettings(root).autoRam,false)
  console.log('System RAM budgets, available memory, cache modes, resident limits and independent opt-outs passed')
  assert.equal(readSettings(root).autoVram,true)
  writeSettings({autoVram:false},root)
  assert.equal(readSettings(root).autoVram,false)
  console.log('VRAM budgets, device choice, portable shortcuts, Linux, preserved flags, opt-out and fallback checks passed')
}finally{
  fs.rmSync(root,{recursive:true,force:true})
}
