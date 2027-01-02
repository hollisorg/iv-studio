// Only query the selected provider. A missing version never redirects a paid request.
import { NODES, modelsIn, tiersIn, SEEDANCE_HF_TIERS, seedanceHfModel, SEEDANCE_TIERS } from './seedance.js'
import { MAGI_NODES, MAGI25_NODES } from './magi.js'
import { SEEDANCE26_FAL, SEEDANCE26_FLASH_FAL, SEEDANCE_FAL_TIERS } from './fal.js'
import { checkLocalOnly } from './localonly.js'

export async function videoOptions(studio, { engine, payer, mode }) {
  if (!['magi2', 'seedance'].includes(engine) || !['text', 'frames', 'reference', 'continue','edit'].includes(mode)) return []
  const magi = engine === 'magi2'
  const clipMode = mode === 'continue' || mode === 'edit'
  if (magi && clipMode && !['plan','key'].includes(payer)) return []
  const route = clipMode ? 'reference' : mode
  if (payer === 'key') return magi ? (clipMode ? ['2.5'] : ['2', '2.5']) : Object.keys(SEEDANCE_TIERS).filter(t => SEEDANCE_TIERS[t].v26 && !SEEDANCE_TIERS[t].comfyOnly)
  if (payer === 'plan') {
    const cli = studio.higgsfieldPlan()
    if (!cli) return []
    const ids = new Set(await cli.videoModels())
    return magi
      ? (clipMode ? ['2.5'] : ['2', '2.5']).filter(v => ids.has(v === '2' ? 'magi_2' : 'magi_2_5'))
      : SEEDANCE_HF_TIERS.filter(tier => (mode !== 'edit' || SEEDANCE_TIERS[tier].v26) && ids.has(seedanceHfModel({ request: { tier } })))
  }
  if (payer === 'fal' && !magi) {
    checkLocalOnly('fal.ai')
    const ids = [SEEDANCE26_FAL[route], SEEDANCE26_FLASH_FAL[route]]
    const query = new URLSearchParams(ids.map(id => ['endpoint_id', id]))
    const res = await fetch('https://api.fal.ai/v1/models?' + query, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error('Unable to read the fal.ai catalog.')
    const offered = new Set((await res.json()).models.map(m => m.endpoint_id))
    return SEEDANCE_FAL_TIERS.filter(tier => !SEEDANCE_TIERS[tier].v26 ? mode !== 'edit' : offered.has(ids[SEEDANCE_TIERS[tier].flash ? 1 : 0]))
  }
  if (payer !== 'comfy') return []
  const comfy = studio.comfy
  const read = async cls => {
    const info = await comfy.objectInfo(cls)
    const def = info?.[cls]
    // A newly installed partner node must also be visible to the pricing and submit paths.
    if (comfy._info) {
      if (def) comfy._info[cls] = def
      else delete comfy._info[cls]
    }
    return def
  }
  if (magi) {
    const [old, current] = await Promise.all([read(MAGI_NODES[route]), read(MAGI25_NODES[route]).catch(() => null)])
    const options = current?.input?.required?.model?.[1]?.options
    return [...(old ? ['2'] : []), ...(options?.some(o => o.key === 'magi-2.5') ? ['2.5'] : [])]
  }
  const def = await read(NODES[route])
  if (!def) return []
  const schema = { [NODES.text]: def }
  if (mode === 'edit') {
    const opts=def.input?.required?.model?.[1]?.options
    return tiersIn(schema).filter(k=> {
      const t=SEEDANCE_TIERS[k]
      const task=opts?.find?.(o=>o.key===t.model)?.inputs?.required?.task_type
      return t.v26 && (task?.[1]?.options || task?.[0])?.includes?.('edit')
    })
  }
  return modelsIn(schema).length ? tiersIn(schema) : tiersIn(schema).filter(t => !SEEDANCE_TIERS[t].v26)
}
