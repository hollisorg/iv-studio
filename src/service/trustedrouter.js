// TrustedRouter, a second router for the prompt writer and the chat, on the person's own key. It has OpenRouter's API at
// another address, so openrouter.js does the work and this file holds what differs. Settings → Providers holds the key
// (sealed by the app); Settings → Prompt writer → TrustedRouter picks the model. Prices are TrustedRouter's, per token.
import { checkOpenrouterKey, OPENROUTER_HEADERS, openrouterModels } from './openrouter.js'

export const TRUSTEDROUTER_API = 'https://api.trustedrouter.com/v1'
export const TRUSTEDROUTER_KEYS_PAGE = 'https://trustedrouter.com/console/api-keys?utm_source=iv-studio'
// the same app attribution headers as OpenRouter's
export const TRUSTEDROUTER_HEADERS = OPENROUTER_HEADERS
const TRUSTEDROUTER = { name: 'TrustedRouter', api: TRUSTEDROUTER_API, headers: TRUSTEDROUTER_HEADERS, models: '/models?output_modalities=text' }

// The writer config llm.js reads. key: the unsealed key.
export function trustedrouterLlm(settings = {}, key = '') {
  return { provider: 'openai', url: TRUSTEDROUTER_API, model: String(settings.trustedrouterModel || '').trim(), vision: !!settings.trustedrouterVision, key: String(key || '').trim(), headers: TRUSTEDROUTER_HEADERS }
}

// GET /key: its model list is public, so only this says whether a key works
export const checkTrustedrouterKey = (key, opts = {}) => checkOpenrouterKey(key, { ...opts, router: TRUSTEDROUTER })
export const trustedrouterModels = (opts = {}) => openrouterModels({ ...opts, router: TRUSTEDROUTER })
