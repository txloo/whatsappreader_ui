import { randomBytes } from 'node:crypto'
import { log } from './logger.js'

const LLM_API_URL = 'https://opencode.ai/zen/v1/chat/completions'
const LLM_CALL_TIMEOUT_MS = 60_000

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
}

function getApiKey(): string {
  const key = process.env.LLM_API_KEY
  if (!key) throw new Error('LLM_API_KEY not set — add it to server/.env')
  return key
}

function makeHeaders(sessionId: string) {
  const requestId = `msg_${randomBytes(16).toString('hex')}`
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${getApiKey()}`,
    'x-opencode-client': 'whatsapp-reader',
    'x-opencode-session': sessionId,
    'x-opencode-request': requestId,
    'x-opencode-project': 'global',
    'User-Agent': 'whatsapp-reader/0.1.0',
  }
}

export async function callLLM(
  messages: LLMMessage[],
  sessionId: string
): Promise<string> {
  const headers = makeHeaders(sessionId)
  const body = {
    model: 'big-pickle',
    messages,
  }

  log.info('llm', `calling OpenCode Zen — ${messages.length} messages, session=${sessionId}`)

  let response: Response
  try {
    response = await fetch(LLM_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(LLM_CALL_TIMEOUT_MS),
    })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    log.error('llm', `OpenCode Zen request failed: ${reason}`)
    throw new Error(`LLM request failed: ${reason}`)
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    log.error('llm', `OpenCode Zen error ${response.status}: ${errorText}`)
    throw new Error(`LLM returned ${response.status}`)
  }

  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[]
  }
  const content = data.choices?.[0]?.message?.content ?? ''
  log.info('llm', `LLM response: ${content.length} chars`)
  return content
}
