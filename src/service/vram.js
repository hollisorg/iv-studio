// Launch-time memory policy. ComfyUI subtracts the reserve from *free*
// VRAM. Don't count the desktop or another program's allocations twice.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isLocalUrl, linuxCommand } from './comfylauncher.js'

const GiB = 1024 ** 3
export function memoryBudget(gpu) {
  const total = gpu?.total / GiB
  const free = gpu?.free / GiB
  if (!Number.isFinite(total) || !Number.isFinite(free) || total < 2 || free < 0 || free > total) return null
  // The 24 GB H3 test succeeded with 8 GB of headroom. Scale down on smaller
  // cards, and leave at least half of available memory for loading weights.
  const target = Math.min(8, Math.round(total / 3 * 2) / 2)
  const reserve = Math.min(target, Math.floor(free) / 2)
  return { name: gpu.name, total: Math.round(total * 10) / 10, free: Math.round(free * 10) / 10, target, reserve }
}

function card(gpus, args, env) {
  if (!Array.isArray(gpus) || !gpus.length) return null
  const ids = args.join(' ').match(/--(?:cuda-device|default-device)(?:=| )\S+/g) || []
  const selected = ids.length ? ids[0].split(/[ =]/)[1] : env.CUDA_VISIBLE_DEVICES
  if (ids.length > 1 || (ids.length && env.CUDA_VISIBLE_DEVICES != null)) return null
  if (selected == null) return gpus.length === 1 ? gpus[0] : null
  if (!/^\d+$/.test(selected)) return null
  // CUDA's default FASTEST_FIRST ordering can differ from nvidia-smi.
  if (gpus.length > 1 && env.CUDA_DEVICE_ORDER !== 'PCI_BUS_ID') return null
  return gpus.find(g => g.index === Number(selected))
}

// Only recognize plain, single-command launchers. No shell expansion or
// evaluation. Unknown setup steps, arguments on shortcuts, control flow,
// chained commands and nonstandard environments use the original launcher.
function portable(file, readLink, depth = 0) {
  if (depth > 2) return null
  if (/\.lnk$/i.test(file)) {
    const link = readLink?.(file)
    if (!link?.target || link.args || (link.cwd && path.resolve(link.cwd).toLowerCase() !== path.dirname(link.target).toLowerCase())) return null
    return portable(link.target, readLink, depth + 1)
  }
  if (!/\.(bat|cmd)$/i.test(file) || fs.statSync(file).size > 32768) return null
  const cwd = path.dirname(file)
  const env = {}
  let plan
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim().replace(/^@/, '')
    if (!line || /^(rem\s|::)/i.test(line)) continue
    if (/^chcp 65001\s*(?:>nul)?$/i.test(line)) continue
    if (/[&|<>^!]/.test(line)) return null
    // Windows batch files often use "echo." to print a blank line.
    if (/^(?:echo(?:\s|\.?$)|pause$|title )/i.test(line)) continue
    if (plan) return null
    if (/^cd \/d "?%~dp0"?$/i.test(line)) continue
    if (line.includes('%')) return null
    const cd = line.match(/^cd \/d "?([^"]+)"?$/i)
    if (cd && path.resolve(cd[1]).toLowerCase() === cwd.toLowerCase()) continue
    const set = line.match(/^set (PYTHONUTF8=1|PYTHONIOENCODING=utf-8)$/i)
    if (set) {
      const [k,v] = set[1].split('=')
      env[k.toUpperCase()] = v
      continue
    }
    const call = line.match(/^call "([^"]+\.bat)"$/i)
    if (call && path.isAbsolute(call[1]) && !Object.keys(env).length) {
      plan = portable(call[1], readLink, depth + 1)
      if (!plan) return null
      continue
    }
    const match = line.match(/^(?:\.\\)?python_embeded\\python\.exe\s+-s\s+(?:\.\\)?ComfyUI\\main\.py(?:\s+(.+))?$/i)
    if (!match) return null
    const tail = match[1] || ''
    const tokens = tail.match(/"[^"]*"|[^\s"]+/g) || []
    if (tokens.join(' ') !== tail) return null
    const args = tokens.map(t => t.replace(/^"|"$/g, ''))
    const command = path.join(cwd, 'python_embeded', 'python.exe')
    const main = path.join(cwd, 'ComfyUI', 'main.py')
    if (!fs.existsSync(command) || !fs.existsSync(main)) return null
    plan = { command, args: ['-s', main, ...args], main, cwd, env }
  }
  return plan
}

function native(file) {
  if (path.basename(file) !== 'main.py') return null
  const [command,args] = linuxCommand(file)
  return { command, args, main: file, cwd: path.dirname(file), env: {} }
}

// ComfyUI releases cached results when available memory crosses this
// threshold. On Windows also budget resident pages while a node is running.
// Never cap allocations or change the page file. All units here are GiB.
export function ramBudget(totalBytes, availableBytes, wholeGiB = false) {
  if (!Number.isFinite(totalBytes) || !Number.isFinite(availableBytes)) return null
  const total = totalBytes / GiB
  const free = availableBytes / GiB
  if (total < 2 || free < 0 || free > total) return null
  // Target an eighth of installed RAM. Under pressure, keep at least
  // two thirds of what's still available for the renderer.
  const target = Math.min(16, Math.max(2, Math.round(total / 8 * 2) / 2))
  const step = wholeGiB ? 1 : 0.5
  const reserve = Math.floor(Math.min(target, free / 3) / step) * step
  const resident = Math.floor((free - reserve) * 2) / 2
  return { total: Math.round(total * 10) / 10, free: Math.floor(free * 10) / 10, reserve, resident }
}

function planRam(plan, settings, cli, platform, readRam, gpu) {
  if (settings.autoRam === false) return { ramReason: 'off' }
  if (plan.args.some(a => /^--(?:cache-\S+|high-ram|disable-mmap)(?:=|$)/.test(a))) return { ramReason: 'custom' }
  // Older ComfyUI versions have no RAM-pressure cache. Never invent a CLI option.
  const option = cli.match(/["']--cache-ram["'][^\n]*type\s*=\s*(float|int)\b/)
  if (!option) return { ramReason: 'unsupported' }
  try {
    const { total, free } = readRam()
    const ram = ramBudget(total, free, option[1] === 'int')
    if (!ram) return { ramReason: 'unavailable' }
    if (ram.reserve < 1) return { ramReason: 'busy' }
    // The RAM-pressure cache watches physical pages, not Windows commit.
    // When the working set is capped, paged-out encoders can stay committed
    // alongside the sampler. Drop spent node outputs as their consumers finish.
    // H3's encoder and sampler alone total about 34 GiB. Below 64 GiB
    // available, allow for their transfers, VAEs and intermediate tensors.
    // Keep caching if the user explicitly prefers warm models.
    const releaseOutputs = platform === 'win32' && gpu && ram.free < 64 && settings.freeAfterRender !== false
    if (releaseOutputs && /["']--cache-none["']/.test(cli)) {
      plan.args.push('--cache-none')
      ram.cache = 'none'
    } else plan.args.push('--cache-ram', String(ram.reserve))
    if (cli.includes('--disable-pinned-memory') && !plan.args.includes('--disable-pinned-memory')) plan.args.push('--disable-pinned-memory')
    // Avoid a tiny fixed working set when other applications already occupy most RAM.
    if (platform === 'win32' && ram.resident >= 6) {
      // CUDA and Windows can commit and touch host pages outside Python's
      // working set as weights move. Leave a second, GPU-sized allowance
      // without squeezing an already small working set below 8 GiB.
      const transfer = gpu ? Math.min(ram.reserve, Math.floor(gpu.total) / 2, Math.max(0, ram.resident - 8)) : 0
      if (transfer > 0) {
        ram.transfer = transfer
        ram.resident -= transfer
      }
      plan.maxResidentBytes = ram.resident * GiB
    }
    else delete ram.resident
    return { ram }
  } catch {
    return { ramReason: 'unavailable' }
  }
}

const systemRam = () => {
  const total = os.totalmem()
  const free = os.freemem()
  const limit = process.constrainedMemory?.()
  const available = process.availableMemory?.()
  return { total: limit ? Math.min(total, limit) : total, free: Math.min(free, available ?? free) }
}

const leave = reason => ({ reason })

async function planVram(plan, settings, cli, driver, env) {
  if (settings.autoVram === false) return leave('off')
  const { args } = plan
  if (!cli.includes('--reserve-vram')) return leave('unsupported')
  const budget = memoryBudget(card(await driver.read(), args, env))
  if (!budget) return leave('gpu')
  if (!budget.reserve) return leave('busy')
  const existing = args.filter(a => /^--reserve-vram(?:=|$)/.test(a))
  if (existing.length > 1) return leave('custom')
  if (existing.length) {
    const i = args.indexOf(existing[0])
    const separate = args[i] === '--reserve-vram'
    const value = separate ? args[i+1] : args[i].slice('--reserve-vram='.length)
    if (!/^\d+(?:\.\d+)?$/.test(value) || Number(value) === 0) return leave('custom')
    budget.target = Math.max(Number(value), budget.target)
    budget.reserve = Math.max(Number(value), budget.reserve)
    args.splice(i, separate ? 2 : 1)
  }
  args.push('--reserve-vram', String(budget.reserve))
  // Offload on consumer GPUs with limited headroom. Don't enable flags
  // unavailable on the user's installed version of ComfyUI.
  if (budget.total <= 24.5 || budget.free < 22) {
    if (/["']--async-offload["'][^\n]*type\s*=\s*int/.test(cli) &&
        !args.some(a => /^--(?:disable-)?async-offload(?:=|$)/.test(a))) {
      args.push('--async-offload', '1')
    }
    for (const flag of ['--disable-dynamic-vram', '--disable-pinned-memory', '--disable-smart-memory']) {
      if (cli.includes(flag) && !args.includes(flag)) args.push(flag)
    }
  }
  return { budget }
}

export async function memoryLaunch(file, settings, driver, { platform = process.platform, readLink, env = process.env, readRam = systemRam } = {}) {
  if (!file || settings.target === 'cloud' || !isLocalUrl(settings.comfyUrl) || platform === 'darwin') return leave('external')
  if (settings.autoVram === false && settings.autoRam === false) return leave('off')
  try {
    const plan = platform === 'win32' ? portable(file, readLink) : native(file)
    if (!plan) return leave('launcher')
    const { args } = plan
    // Explicit allocation policies and alternative backends win.
    if (args.some(a => /^--(?:cpu|directml|oneapi-device-selector|fast-disk|vram-headroom|highvram|lowvram|novram|normalvram|gpu-only|enable-dynamic-vram|disable-offload|multi-gpu)(?:=|$)/.test(a))) return leave('custom')
    const cli = fs.readFileSync(path.join(path.dirname(plan.main), 'comfy', 'cli_args.py'), 'utf8')
    const gpu = await planVram(plan, settings, cli, driver, env).catch(() => leave('unavailable'))
    if (gpu.reason === 'custom') return gpu
    const host = planRam(plan, settings, cli, platform, readRam, gpu.budget)
    return { ...gpu, ...host, ...(gpu.budget || host.ram ? { plan } : {}) }
  } catch {
    return leave('unavailable')
  }
}
