// Compare robust midtone channel levels, ignoring bars, highlights and single-frame flashes.
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))
const median = xs => [...xs].sort((a,b) => a-b)[Math.floor(xs.length/2)]
export function levels(rgb) {
  const sums = [0,0,0]
  let n = 0
  for (let i = 0; i < rgb.length; i += 3) {
    const low = Math.min(rgb[i],rgb[i+1],rgb[i+2]), high = Math.max(rgb[i],rgb[i+1],rgb[i+2])
    if (high < 24 || high > 245 || high-low > 90) continue
    for (let k=0;k<3;k++) sums[k] += rgb[i+k]
    n++
  }
  return n < rgb.length/150 ? null : sums.map(v=>v/n)
}
export function matchLevels(source, target) {
  if (!source || !target) return null
  const ratios = source.map((v,i) => target[i]/Math.max(12,v))
  const exposure = clamp(median(ratios),0.72,1.38)
  return ratios.map(x=>+clamp(x,exposure*0.86,exposure*1.14).toFixed(4))
}
export function gains(rgb, warmth = 0, exposure = 0) {
  return rgb.map((v,i)=>+clamp(v * (1 + (1-i)*warmth) * (1+exposure),0.5,1.75).toFixed(4))
}
export function paintRGB(data, rgb) {
  for(let i=0;i<data.length;i+=4){
    data[i]*=rgb[0]; data[i+1]*=rgb[1]; data[i+2]*=rgb[2]
  }
}
// A burst of changes followed by stable frames. Skip uniform camera motion.
export function unstableFrames(frames) {
  if(frames.length < 10) return 0
  const diffs = frames.slice(1).map((frame,i)=>{
    let sum=0
    for(let j=0;j<frame.length;j++) sum+=Math.abs(frame[j]-frames[i][j])
    return sum/frame.length
  })
  const stable = median(diffs.slice(-5))
  if (stable>12) return 0
  const early = diffs.slice(0, Math.min(6,diffs.length-5))
  const bad = early.map(x=>x>Math.max(14,stable*3))
  return bad.filter(Boolean).length >= 2 ? bad.lastIndexOf(true)+1 : 0
}
