import { writeFileSync, mkdirSync, readdirSync, readFileSync, existsSync } from 'node:fs'
import path from 'node:path'
import { callLLM, type LLMMessage } from './llmClient.js'
import type { MemoryStore } from './memoryStore.js'
import type { StarredStore } from './starred.js'
import { normalizeMessage } from './normalize.js'
import { log } from './logger.js'

export interface LLMChatResponse {
  reply: string
  sorted: SortedProject[]
}

export interface SortedProject {
  projectId: string
  projectName: string
  chatJid: string
  messageIds: string[]
}

export interface SortedMessages {
  projectId: string
  projectName: string
  chatJid: string
  messageIds: string[]
}

interface LLMCategorization {
  projectId: string
  projectName: string
  messageIds: string[]
}

interface LLMOutput {
  categorizations: LLMCategorization[]
  summary: string
}

const SESSIONS = new Map<string, LLMMessage[]>()
const SORTED_DIR = path.resolve(process.cwd(), 'data', 'sorted')
const WELCOME: LLMMessage = {
  role: 'assistant',
  content: "Hi! I can help you sort WhatsApp messages by project. Select a starred chat, then tell me how to categorize the messages.",
}

function getSession(sessionId: string): LLMMessage[] {
  let history = SESSIONS.get(sessionId)
  if (!history) {
    history = [WELCOME]
    SESSIONS.set(sessionId, history)
  }
  return history
}

function buildMessagesContext(store: MemoryStore, chatJid: string): string {
  const raw = store.getAllMessages(chatJid)
  const lines: string[] = []
  for (const msg of raw) {
    const norm = normalizeMessage(msg)
    if (!norm) continue
    const sender = norm.fromMe ? '(me)' : norm.participant ? norm.participant.split('@')[0] : 'unknown'
    const date = new Date(norm.ts * 1000).toISOString()
    lines.push(`[${norm.id}] ${date} ${sender}: ${norm.text || `(${norm.type})`}`)
  }
  return lines.join('\n')
}

function buildSystemPrompt(
  messagesContext: string,
  projects: { id: string; name: string }[],
  chatName: string
): string {
  const projectList = projects.map((p) => `- ${p.name} (id: ${p.id})`).join('\n')
  return [
    'You are a WhatsApp message categorization assistant.',
    'You help the user sort messages from a group chat by project.',
    '',
    'Available projects (from Firebase):',
    projectList || '(no projects found)',
    '',
    `Messages from chat "${chatName}":`,
    messagesContext || '(no messages)',
    '',
    'When the user asks you to categorize/sort messages, respond with valid JSON in this exact format:',
    '```json',
    JSON.stringify({
      categorizations: [{ projectId: 'string', projectName: 'string', messageIds: ['string'] }],
      summary: 'Brief explanation of categorization decisions',
    }, null, 2),
    '```',
    '',
    'Rules:',
    '- Only categorize text messages (skip system/protocol messages)',
    '- A message can belong to at most one project',
    '- If a message doesn\'t fit any project, mention it in the summary',
    '- Keep categorizations focused — the user defines what each project is',
    '- Always respond with the JSON block when categorizing',
    '- For general conversation (not categorization), respond normally',
  ].join('\n')
}

function parseLLMOutput(raw: string): LLMOutput | null {
  const jsonMatch = raw.match(/```json\s*([\s\S]*?)```/)
  if (!jsonMatch) {
    try {
      const parsed = JSON.parse(raw)
      if (parsed.categorizations) return parsed as LLMOutput
    } catch {
      return null
    }
    return null
  }
  try {
    return JSON.parse(jsonMatch[1]) as LLMOutput
  } catch {
    return null
  }
}

function writeSortedFiles(
  categorizations: LLMCategorization[],
  chatJid: string
): SortedProject[] {
  mkdirSync(SORTED_DIR, { recursive: true })
  const timestamp = Date.now()
  const results: SortedProject[] = []

  for (const cat of categorizations) {
    if (!cat.projectId || !cat.messageIds?.length) continue

    const filename = `${cat.projectId}_${chatJid.replace(/[^a-zA-Z0-9]/g, '_')}_${timestamp}.txt`
    const lines = [
      `@project ${cat.projectId}`,
      `@chat ${chatJid}`,
      ...cat.messageIds,
    ]
    writeFileSync(path.join(SORTED_DIR, filename), lines.join('\n'), 'utf-8')
    log.info('llm', `wrote sorted file: ${filename} (${cat.messageIds.length} messages)`)

    results.push({
      projectId: cat.projectId,
      projectName: cat.projectName || cat.projectId,
      chatJid,
      messageIds: cat.messageIds,
    })
  }

  return results
}

export async function chat(
  sessionId: string,
  userMessage: string,
  chatJid: string,
  store: MemoryStore,
  projects: { id: string; name: string }[]
): Promise<LLMChatResponse> {
  const history = getSession(sessionId)
  const messagesContext = buildMessagesContext(store, chatJid)
  const chatName = store.getChat(chatJid)?.name ?? chatJid

  const systemPrompt = buildSystemPrompt(messagesContext, projects, chatName)

  history.push({ role: 'user', content: userMessage })

  const llmMessages: LLMMessage[] = [
    { role: 'system', content: systemPrompt },
    ...history.filter((m) => m.role !== 'system'),
  ]

  const rawReply = await callLLM(llmMessages, sessionId)

  history.push({ role: 'assistant', content: rawReply })

  const output = parseLLMOutput(rawReply)
  let sorted: SortedProject[] = []
  let reply = rawReply

  if (output?.categorizations?.length) {
    sorted = writeSortedFiles(output.categorizations, chatJid)
    reply = output.summary || rawReply
  }

  return { reply, sorted }
}

export function clearHistory(sessionId: string): void {
  SESSIONS.delete(sessionId)
  log.info('llm', `cleared history for session ${sessionId}`)
}

export function readSortedFiles(): SortedMessages[] {
  if (!existsSync(SORTED_DIR)) return []

  const files = readdirSync(SORTED_DIR)
    .filter((f) => f.endsWith('.txt'))

  const results: SortedMessages[] = []

  for (const file of files) {
    try {
      const raw = readFileSync(path.join(SORTED_DIR, file), 'utf-8')
      const lines = raw.split(/\r?\n/).filter(Boolean)
      let projectId = ''
      let chatJid = ''
      const messageIds: string[] = []

      for (const line of lines) {
        if (line.startsWith('@project ')) projectId = line.slice(9).trim()
        else if (line.startsWith('@chat ')) chatJid = line.slice(6).trim()
        else if (!line.startsWith('#')) messageIds.push(line.trim())
      }

      if (projectId && messageIds.length) {
        results.push({
          projectId,
          projectName: projectId,
          chatJid,
          messageIds,
        })
      }
    } catch {
      /* skip invalid files */
    }
  }

  return results
}
