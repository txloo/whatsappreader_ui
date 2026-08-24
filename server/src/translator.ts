import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { log } from './logger.js'

export type TranslationMap = Record<string, string>

const BATCH_SIZE = 128
const API_URL = 'https://translation.googleapis.com/language/translate/v2'

function getApiKey(): string {
  const key = process.env.GOOGLE_TRANSLATE_API_KEY
  if (!key) {
    throw new Error('GOOGLE_TRANSLATE_API_KEY is not set — add it to server/.env')
  }
  return key
}

function translationsDir(exportDir: string): string {
  return path.join(exportDir, 'translations')
}

function translationsFile(exportDir: string, lang: string): string {
  return path.join(translationsDir(exportDir), `${lang}.json`)
}

export async function loadTranslations(exportDir: string, lang: string): Promise<TranslationMap> {
  try {
    const raw = await fsp.readFile(translationsFile(exportDir, lang), 'utf-8')
    return JSON.parse(raw) as TranslationMap
  } catch {
    return {}
  }
}

async function saveTranslations(exportDir: string, lang: string, map: TranslationMap): Promise<void> {
  const dir = translationsDir(exportDir)
  await fsp.mkdir(dir, { recursive: true })
  await fsp.writeFile(translationsFile(exportDir, lang), JSON.stringify(map, null, 2), 'utf-8')
}

interface TranslateApiResponse {
  data: {
    translations: { translatedText: string; detectedSourceLanguage?: string }[]
  }
}

async function translateBatch(texts: string[], targetLang: string, sourceLang?: string): Promise<string[]> {
  const key = getApiKey()
  const params = new URLSearchParams({ key, target: targetLang })
  if (sourceLang) params.set('source', sourceLang)

  const res = await fetch(`${API_URL}?${params}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ q: texts }),
  })

  if (!res.ok) {
    const body = await res.text().catch(() => '')
    if (res.status === 403) {
      throw new Error(`Google Translate API key invalid or quota exceeded (403)`)
    }
    if (res.status === 400) {
      throw new Error(`Google Translate API bad request (400): ${body}`)
    }
    throw new Error(`Google Translate API error ${res.status}: ${body}`)
  }

  const json = (await res.json()) as TranslateApiResponse
  return json.data.translations.map((t) => t.translatedText)
}

export async function translateText(text: string, targetLang: string, sourceLang?: string): Promise<string> {
  const results = await translateBatch([text], targetLang, sourceLang)
  return results[0]
}

export async function translateMessages(
  exportDir: string,
  lang: string,
  messages: { id: string; text: string }[],
  sourceLang?: string,
  onProgress?: (done: number, total: number) => void
): Promise<TranslationMap> {
  const existing = await loadTranslations(exportDir, lang)
  const toTranslate = messages.filter((m) => m.text && !existing[m.id])

  const skipped = messages.length - toTranslate.length
  if (skipped > 0) {
    log.info('translate', `skipping ${skipped}/${messages.length} already-translated messages for ${lang}`)
  }
  if (toTranslate.length === 0) {
    log.info('translate', `all ${messages.length} messages already translated to ${lang}`)
    return existing
  }

  log.info('translate', `translating ${toTranslate.length} messages to ${lang}`)
  const results: TranslationMap = { ...existing }

  for (let i = 0; i < toTranslate.length; i += BATCH_SIZE) {
    const batch = toTranslate.slice(i, i + BATCH_SIZE)
    const texts = batch.map((m) => m.text)

    try {
      const translated = await translateBatch(texts, lang, sourceLang)
      for (let j = 0; j < batch.length; j++) {
        results[batch[j].id] = translated[j]
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      log.warn('translate', `batch translation failed at offset ${i}: ${reason}`)
      for (const msg of batch) {
        if (!results[msg.id]) {
          results[msg.id] = `[translation failed: ${reason}]`
        }
      }
    }

    if (onProgress) {
      onProgress(Math.min(i + BATCH_SIZE, toTranslate.length), toTranslate.length)
    }
  }

  await saveTranslations(exportDir, lang, results)
  onProgress?.(toTranslate.length, toTranslate.length)
  log.info('translate', `saved ${Object.keys(results).length} translations to ${lang}`)
  return results
}
