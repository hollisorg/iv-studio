// The 2 MP join used to upscale every previous frame into a single float
// tensor, concatenate a second tensor and decode the saved movie once more.
// On local, unenhanced Continue jobs encode just the new take in ComfyUI,
// then stream the two files through the bundled ffmpeg with bounded threads.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const run = promisify(execFile)
const stat = file => {
  const { size, mtimeMs } = fs.statSync(file)
  return { size, mtimeMs }
}
async function inspect(ffprobe, file) {
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries',
    'stream=codec_type,nb_frames,r_frame_rate,avg_frame_rate,width,height,duration', '-of', 'json', file],
    { windowsHide: true, timeout: 30000 })
  const streams = JSON.parse(stdout).streams
  const v = streams.find(s => s.codec_type === 'video')
  if (!v || !streams.some(s => s.codec_type === 'audio')) return null
  const frames = Number(v.nb_frames)
  if (!Number.isSafeInteger(frames) || frames < 1 || v.r_frame_rate !== '24/1' ||
      v.avg_frame_rate !== '24/1' || !(Math.abs(Number(v.duration) * 24 - frames) < 0.1)) return null
  return { frames, width: v.width, height: v.height }
}

// Stay on the original path for remote assets, VFR and cases where
// ComfyUI's source isn't the same local movie (e.g. a processed reference).
export async function streamPlan(preview, plan, ffprobe) {
  const r = preview?.request
  if (r?.mode !== 'continue' || !r.continueFull || plan.finish?.enhancer !== 'none' ||
      plan.resolved.fps !== 24 || r.voiceLine || !r.continueRefs) return null
  const video = preview.asked?.media?.find(m => m.kind === 'video')
  if (!video?.file || video.softMouth || !path.isAbsolute(video.file)) return null
  try {
    const info = await inspect(ffprobe, video.file)
    if (!info || info.frames <= r.overlapFrames) return null
    return { source: video.file, ...stat(video.file), prefix: info.frames - r.overlapFrames,
      mix: r.media.some(m => m.kind === 'audio'), frames: preview.resolved.frames }
  } catch { return null }
}

export function streamGraph(g, plan, save) {
  if (plan.resolved.singlePass) {
    g['701'].inputs.filenames = [save, 0]
    g['704'].inputs.source = ['701', 0]
    for (const id of ['702', '703']) delete g[id]
  } else {
    g['30'].inputs.images = ['28', 0]
    g['30'].inputs.audio = ['814', 0]
    g['44'].inputs.string_a = 'H3/parts/'
    g['51'].inputs.source = ['45', 0]
    for (const id of ['50', '630', '631', '632', '633', '683']) delete g[id]
  }
  // The preview job already made the small joined copy.
  for (const id of ['613','614','615','616','617','618','619','620','682']) delete g[id]
  return g
}

export async function streamMovie({ ffmpeg, ffprobe, part, join, window }) {
  const { source, prefix, frames, mix } = join
  const unchanged = () => {
    const now = stat(source)
    if (now.size !== join.size || now.mtimeMs !== join.mtimeMs) throw new Error('The source video changed during the finish. Reopen the original and try again.')
  }
  unchanged()
  const take = await inspect(ffprobe, part)
  if (!take || take.frames !== frames) throw new Error('The new take has an unexpected frame count or missing sound.')
  const { width, height } = take
  const dir = path.join(path.dirname(part), '..', 'final')
  fs.mkdirSync(dir, { recursive: true })
  const stem = path.basename(part, path.extname(part))
  const nonce = randomUUID()
  const dest = path.join(dir, stem + '_' + nonce.slice(0, 8) + '.mp4')
  const temp = path.join(dir, '.' + nonce + '.tmp')
  const samples = prefix * 2000 // 48 kHz at 24 fps
  const scale = 'scale=' + width + ':' + height + ':force_original_aspect_ratio=increase:flags=lanczos,crop=' + width + ':' + height
  const fmt = 'format=yuv420p,setsar=1,setpts=PTS-STARTPTS'
  const sound = 'aresample=48000,aformat=sample_fmts=fltp:channel_layouts=stereo,asetpts=PTS-STARTPTS'
  const gate = window?.from != null
    ? ',afade=t=in:st=' + window.from + ':d=0.014,afade=t=out:st=' + (window.to - .022) + ':d=0.022'
    : ''
  const filters = [
    '[0:v]trim=end_frame=' + prefix + ',' + scale + ',' + fmt + '[head]',
    '[1:v]' + fmt + '[take]',
    '[head][take]concat=n=2:v=1:a=0[v]',
    '[0:a]' + sound + (mix ? '' : ',apad,atrim=end_sample=' + samples) + '[old]',
    '[1:a]' + sound + gate + ',adelay=' + samples + 'S:all=1[new]',
    '[old][new]amix=inputs=2:duration=longest:normalize=0,alimiter=limit=0.97:level=false:latency=true,apad,atrim=end_sample=' + (prefix + frames) * 2000 + '[a]'
  ]
  try {
    await run(ffmpeg, ['-v','error','-nostdin','-xerror','-filter_complex_threads','2',
      '-threads','2','-i',source,'-threads','2','-i',part,'-filter_complex',filters.join(';'),
      '-map','[v]','-map','[a]','-c:v','libx264','-threads','3','-preset','veryfast','-crf','17',
      '-r','24','-c:a','aac','-b:a','192k','-movflags','+faststart','-f','mp4',temp], { windowsHide:true })
    unchanged()
    const ready = await inspect(ffprobe, temp)
    if (ready?.frames !== prefix + frames || ready.width !== width || ready.height !== height) throw new Error('Joined movie did not pass verification.')
    fs.renameSync(temp, dest)
    return dest
  } finally { fs.rmSync(temp, { force: true }) }
}

// A word timestamp can fall before the final unvoiced consonant. Listen for
// a pause after that quiet tail. Keep the original cut if speech continues.
// Mono float32 LE, 16 kHz, measured in 10 ms blocks relative to this voice.
function quietEnd(pcm, cut) {
  if (!pcm) return cut
  const end = Math.round(cut * 16000)
  const rms = offset => {
    const i = end + offset * 160
    let sum = 0
    for (let n = i; n < i + 160; n++) sum += pcm.readFloatLE(n * 4) ** 2
    return Math.sqrt(sum / 160)
  }
  if (end < 4000 || (end + 4000) * 4 > pcm.length) return cut
  let voice = 0
  for (let k = -25; k < 0; k++) voice = Math.max(voice, rms(k))
  if (!(voice > 0)) return cut
  for (let k = 0; k < 25; k++) {
    // Require a quiet final 60 ms, including the 22 ms fade.
    if (!(rms(k) < voice * (k < 19 ? .25 : .1))) return cut
  }
  return cut + .25
}

// A single English line only. A missing word, an ambiguous match, or an
// incomplete timestamp means we keep the raw soundtrack for review.
const tokens = text => String(text).toLowerCase().match(/[a-z0-9]+/g) || []
export function scriptWindow(prompt, chunks, duration, pcm) {
  const lines = [...(prompt || '').matchAll(/<d>([^<>]*)<\/d>/gi)]
  if (lines.length !== 1 || !/^\s*\[English\]/i.test(lines[0][1])) return null
  const want = tokens(lines[0][1].replace(/^\s*\[English\]/i, ''))
  if (want.length < 2 || want.length > 16) return null
  const words = chunks.flatMap(c => tokens(c.text).map(word => ({ word, time:c.timestamp })))
  const hits = []
  for (let i = 0; i <= words.length - want.length; i++) {
    if (want.every((w, j) => words[i + j].word === w)) hits.push(i)
  }
  if (hits.length !== 1) return null
  const left = hits[0], right = left + want.length
  // Reject truncated, unordered or overlapping timestamps. Cutting on a
  // guessed boundary could remove dialogue the person meant to keep.
  let previous = 0
  for (const { timestamp: time } of chunks) {
    if (!Array.isArray(time) || !time.every(Number.isFinite) || time.length !== 2 ||
        time[0] < previous || time[1] < time[0] || time[1] > duration + .05) return null
    previous = time[1]
  }
  // Whisper may omit unrelated speech altogether. Even an exact transcript
  // only vouches for the timed span of the words it recognized.
  const start = words[left].time[0]
  const stop = words[right-1].time[1]
  if (!Number.isFinite(start) || !Number.isFinite(stop) || stop - start < want.length * .095 ||
      start < 0 || stop > duration + .05) return null
  // An implausible multi-second word can hide an entire other line.
  if (words.slice(left, right).some(w => w.time[1] - w.time[0] > 1.2)) return null
  const lead = left ? Math.min(.22, (start - words[left - 1].time[1]) * .48) : .16
  const tail = right < words.length ? Math.min(.1, (words[right].time[0] - stop) * .48) : .1
  const from = Math.max(0, start - lead)
  const to = Math.min(duration, quietEnd(pcm, stop + tail))
  if (!left && right === words.length && from === 0 && to === duration) return { clean:true }
  return { from, to }
}

// The renderer can still hold the VAE and frame buffers when history first
// reports success. Give Windows a short window to reclaim those pages.
export async function dialogueReady(free = os.freemem, pause = () => new Promise(resolve => setTimeout(resolve, 1000))) {
  for (let i = 0; i <= 20; i++) {
    if (free() >= 10 * 1024 ** 3) return true
    if (i < 20) await pause()
  }
  return false
}

export async function dialogueWindow({ part, prompt, frames, ffmpeg, dataDir, resourcesDir }) {
  const root = path.join(dataDir, 'voiceengine')
  const python = path.join(root, 'venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python')
  const model = path.join(root, 'models', 'whisper')
  const keep = reason => ({ message: reason + ' The full soundtrack was kept.' })
  if (!fs.existsSync(python) || !fs.existsSync(path.join(model, 'model.safetensors'))) return keep('Set up Voices for local dialogue checking.')
  if (!(await dialogueReady())) return keep('Too little free memory to check dialogue.')
  const pcm = path.join(os.tmpdir(), 'iv-line-' + randomUUID() + '.pcm')
  try {
    await run(ffmpeg, ['-v','error','-nostdin','-i',part,'-t','16','-ac','1','-ar','16000','-f','f32le',pcm], { windowsHide:true, timeout:30000 })
    const { stdout } = await run(python, ['-B','-I',path.join(resourcesDir,'python','h3_words.py'),model,pcm], {
      windowsHide:true, timeout:180000, env:{ ...process.env, HF_HUB_OFFLINE:'1', TRANSFORMERS_OFFLINE:'1',
        HF_HUB_DISABLE_PROGRESS_BARS:'1', CUDA_VISIBLE_DEVICES:'-1' }
    })
    const win = scriptWindow(prompt, JSON.parse(stdout.trim().split('\n').at(-1)), frames / 24, fs.readFileSync(pcm))
    if (!win) return keep('Could not match the line with confidence.')
    if (win.clean) return { message:'Whisper heard only the scripted line. Sound unchanged.' }
    return { ...win, message:'Kept the scripted line from ' + win.from.toFixed(2) + ' to ' + win.to.toFixed(2) + ' seconds in the take. Check the sound before using this version.' }
  } catch { return keep('The local dialogue check could not finish.') }
  finally { fs.rmSync(pcm, { force:true }) }
}
