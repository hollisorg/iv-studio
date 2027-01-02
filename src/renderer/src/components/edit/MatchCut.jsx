import { useEffect, useRef, useState } from 'react'
import { gains, matchLevels, paintRGB } from '../../../../service/cutmatch'
import './MatchCut.css'

function Swatch({sample, rgb, label}) {
  const ref=useRef(null)
  useEffect(()=>{
    if (!sample) return
    const ctx=ref.current.getContext('2d'), frame=ctx.createImageData(128,72)
    const bytes=atob(sample.thumb)
    for(let i=0,j=0;i<bytes.length;i+=3,j+=4) {
      for(let k=0;k<3;k++) frame.data[j+k]=bytes.charCodeAt(i+k)
      frame.data[j+3]=255
    }
    if(rgb) paintRGB(frame.data,rgb)
    ctx.putImageData(frame,0,0)
  },[sample,rgb])
  return <div><canvas ref={ref} width="128" height="72"/><span className="mono small">{label}</span></div>
}

export default function MatchCut({clip, clips, media, apply, loop, looping, locked}) {
  const choices=clips.filter(c=>c.track===clip.track && c.id!==clip.id && media[c.media]?.kind==='video').sort((a,b)=>a.start-b.start)
  const [id,choose]=useState(()=>choices.filter(c=>c.start<clip.start).at(-1)?.id || choices[0]?.id || '')
  const [scene,select]=useState([])
  const [warm,warmth]=useState(0), [ev,expose]=useState(0)
  const [on,open]=useState(false), [samples,show]=useState(null), [error,fail]=useState('')
  const reference=choices.find(x=>x.id===id)
  const targets=[clip,...choices.filter(c=>scene.includes(c.id) && c.id!==id)]
  const sources=[...targets,...(reference?[reference]:[])].map(c=>[c.id,media[c.media].path,c.in,c.out-c.in])
  const query=JSON.stringify(sources)
  useEffect(()=>{
    if(!on) return
    let live=true
    show(null); fail('')
    async function sample(){
      const data={}
      for(const [key,...args] of JSON.parse(query)) {
        if(!live) return
        data[key]=await window.ivstudio.edits.sampleCut(...args)
      }
      if(live) show(data)
    }
    sample().catch(err=>live && fail(err.message))
    return ()=>{live=false}
  },[on,query])
  const current=samples?.[clip.id], ref=samples?.[id]
  const base=c=>reference ? matchLevels(samples?.[c.id]?.rgb,ref?.rgb) : [1,1,1]
  const rgb=c=>gains(base(c)||[1,1,1],warm,ev)
  const ok=current && targets.every(c=>base(c))
  const trim=current?.skip/current?.fps
  const label=c=>c.start.toFixed(1)+'s · '+(media[c.media]?.name || media[c.media]?.path.split(/[\\/]/).pop())
  return <div className="ed-match">
    <button className="btn btn-small" aria-expanded={on} onClick={()=>open(!on)}>Match the cut {on?'−':'+'}</button>
    {on && <>
      <label>Match to<select value={id} onChange={e=>choose(e.target.value)}>
        <option value="">Manual adjustments</option>
        {choices.map(c=><option key={c.id} value={c.id}>{label(c)}</option>)}
      </select></label>
      {error ? <span role="alert">{error}</span> : !current ? <span role="status">Sampling shots…</span> : <>
        <div className="ed-match-pair"><Swatch sample={current} label="Original"/><Swatch sample={current} rgb={rgb(clip)} label="Proposed"/></div>
        {ref && <Swatch sample={ref} label="Reference · original"/>}
        {!ok && <span>Too few neutral pixels for automatic matching. Try manual adjustments.</span>}
        {[[warm,warmth,'Warmth'],[ev,expose,'Exposure']].map(([v,change,name])=><label key={name}>{name} {Math.round(v*100)}%<input type="range" min="-0.25" max="0.25" step="0.01" value={v} onChange={e=>change(+e.target.value)}/></label>)}
        {!!choices.length && <details><summary>Include other shots in this scene</summary>
          {choices.filter(c=>c.id!==id).map(c=><label key={c.id}><input type="checkbox" checked={scene.includes(c.id)} onChange={e=>select(e.target.checked?[...scene,c.id]:scene.filter(x=>x!==c.id))}/>{label(c)}</label>)}
        </details>}
        <button className="btn btn-primary" disabled={locked || !ok} onClick={()=>apply(targets.map(c=>({...c,grade:{rgb:rgb(c)},gradeKept:undefined})))}>Apply to {targets.length} {targets.length===1?'shot':'shots'}</button>
        <button className="btn btn-small" onClick={()=>loop(clip)}>{looping?'Stop loop':'Loop cut'}</button>
        {trim>0 && !clip.fadeIn && trim<clip.out-clip.in-0.15 && <div className="small">Unstable opening · {current.skip} frames. {current.hasAudio?'Check for early dialogue. This also trims the opening audio. ':''}Leaves a gap, keeping later timing fixed.
          <button className="btn btn-small" disabled={locked} onClick={()=>apply([{...clip,in:clip.in+trim,start:clip.start+trim}])}>Trim {current.skip} frames</button></div>}
      </>}
    </>}
  </div>
}
