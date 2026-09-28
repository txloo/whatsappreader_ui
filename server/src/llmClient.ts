import { randomBytes } from 'node:crypto'
import { log } from './logger.js'

const GO_URL = 'https://opencode.ai/zen/go/v1/chat/completions'
const LLM_API_URL = process.env.LLM_API_URL ?? GO_URL
const LLM_MODEL = process.env.LLM_MODEL ?? 'glm-5.3-flash'

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string | null
  tool_calls?: ToolCall[]
  tool_call_id?: string
}

export interface ToolDefinition {
  type: 'function'
  function: {
    name: string
    description: string
    parameters: {
      type: 'object'
      properties: Record<string, unknown>
      required?: string[]
    }
  }
}

export interface ToolCall {
  id: string
  type: 'function'
  function: {
    name: string
    arguments: string
  }
}

export interface LLMCallResult {
  content: string
  toolCalls: ToolCall[]
}

function getApiKey(): string {
  const isGo = LLM_API_URL === GO_URL
  const key = isGo
    ? (process.env.LLM_API_KEY_GO ?? process.env.LLM_API_KEY)
    : process.env.LLM_API_KEY
  if (!key) {
    throw new Error(isGo ? 'LLM_API_KEY_GO not set — add it to server/.env' : 'LLM_API_KEY not set — add it to server/.env')
  }
  return key
}

function makeHeaders(sessionId: string) {
  const requestId = `msg_${randomBytes(16).toString('hex')}`
  return {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${getApiKey()}`,
    'x-opencode-client': 'cli',
    'x-opencode-session': sessionId,
    'x-opencode-request': requestId,
    'x-opencode-project': 'global',
    'User-Agent': 'opencode/1.17.0',
  }
}

function parseXmlToolCalls(content: string): ToolCall[] {
  if (!content || !content.includes('<tool_call>')) return []
  const calls: ToolCall[] = []
  const callRegex = /<tool_call>\s*<function>([\s\S]*?)<\/function>\s*<parameters>([\s\S]*?)<\/parameters>\s*<\/tool_call>/g
  let match: RegExpExecArray | null
  while ((match = callRegex.exec(content)) !== null) {
    const name = match[1].trim()
    const paramXml = match[2]
    const args: Record<string, string> = {}
    const paramRegex = /<parameter\s+name="([^"]+)">([\s\S]*?)<\/parameter>/g
    let pMatch: RegExpExecArray | null
    while ((pMatch = paramRegex.exec(paramXml)) !== null) {
      args[pMatch[1]] = pMatch[2].trim()
    }
    calls.push({
      id: `xml_${Date.now()}_${Math.random().toString(36).slice(2)}`,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    })
  }
  return calls
}

function extractToolCalls(message?: {
  content?: string | null
  tool_calls?: ToolCall[]
}): { content: string; toolCalls: ToolCall[] } {
  const native = message?.tool_calls && message.tool_calls.length > 0 ? message.tool_calls : []
  const xml = message?.content ? parseXmlToolCalls(message.content) : []
  return {
    content: message?.content ?? '',
    toolCalls: native.length > 0 ? native : xml,
  }
}

export async function callLLM(
  messages: LLMMessage[],
  sessionId: string,
  options?: { tools?: ToolDefinition[] }
): Promise<LLMCallResult> {
  const headers = makeHeaders(sessionId)
  const body: Record<string, unknown> = {
    model: LLM_MODEL,
    messages,
  }
  if (options?.tools?.length) {
    body.tools = options.tools
    body.tool_choice = 'auto'
  }

  log.info('llm', `calling ${LLM_API_URL} (model ${LLM_MODEL}) — ${messages.length} messages, session=${sessionId}`)

  let response: Response
  try {
    response = await fetch(LLM_API_URL, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    })
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    log.error('llm', `LLM request to ${LLM_API_URL} failed: ${reason}`)
    if (err instanceof Error && err.stack) log.debug('llm', err.stack)
    throw new Error(`LLM request failed: ${reason}`)
  }

  if (!response.ok) {
    const errorText = await response.text().catch(() => '')
    log.error('llm', `LLM API error ${response.status} ${response.statusText} from ${LLM_API_URL} (model ${LLM_MODEL}, session=${sessionId})`)
    if (errorText) log.error('llm', `LLM API error body: ${errorText}`)
    else log.warn('llm', 'LLM API returned no error body')
    const requestId = response.headers.get('x-request-id')
    if (requestId) log.error('llm', `LLM API x-request-id: ${requestId}`)
    throw new Error(`LLM returned ${response.status}${errorText ? `: ${errorText}` : ''}`)
  }

  const raw = await response.text().catch(() => '')
  let data: {
    choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[]
  }
  try {
    data = JSON.parse(raw) as {
      choices?: { message?: { content?: string; tool_calls?: ToolCall[] } }[]
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err)
    log.error('llm', `LLM API returned non-JSON response from ${LLM_API_URL}: ${reason}`)
    log.error('llm', `LLM API response body: ${raw.slice(0, 4000)}`)
    throw new Error(`LLM API returned non-JSON response: ${reason}`)
  }
  const result = extractToolCalls(data.choices?.[0]?.message)
  const preview = result.content.length > 2000
    ? result.content.slice(0, 2000) + '\n… [truncated]'
    : result.content
  log.info('llm', `LLM response: ${result.content.length} chars, ${result.toolCalls.length} tool calls\n${preview}`)
  return result
}