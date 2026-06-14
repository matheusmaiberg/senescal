// Lê secrets do app/.dev.vars (sem dependência de dotenv) com fallback p/ process.env.
// Usado pelos scripts de provisionamento/fetch do Beds24.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const here = dirname(fileURLToPath(import.meta.url))
const DEV_VARS = resolve(here, '../../app/.dev.vars')

function parseDevVars(): Record<string, string> {
  try {
    const raw = readFileSync(DEV_VARS, 'utf8')
    const out: Record<string, string> = {}
    for (const line of raw.split('\n')) {
      const t = line.trim()
      if (!t || t.startsWith('#')) continue
      const eq = t.indexOf('=')
      if (eq < 0) continue
      const key = t.slice(0, eq).trim()
      let val = t.slice(eq + 1).trim()
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1)
      }
      out[key] = val
    }
    return out
  } catch {
    return {}
  }
}

const fileVars = parseDevVars()

/** Lê uma var: process.env tem prioridade, depois app/.dev.vars. */
export function env(key: string, fallback = ''): string {
  return process.env[key] ?? fileVars[key] ?? fallback
}

/** Config de cliente Beds24 a partir do ambiente. Lança se faltar token. */
export function beds24ConfigFromEnv() {
  const apiToken = env('BEDS24_API_TOKEN')
  const refreshToken = env('BEDS24_REFRESH_TOKEN')
  const propId = env('BEDS24_PROP_ID')
  if (!apiToken && !refreshToken) {
    throw new Error('Defina BEDS24_API_TOKEN ou BEDS24_REFRESH_TOKEN em app/.dev.vars')
  }
  return { apiToken, refreshToken, propId }
}
