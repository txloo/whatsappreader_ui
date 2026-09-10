import { writeFileSync, mkdirSync, readFileSync, readdirSync, existsSync, statSync } from 'node:fs'
import path from 'node:path'
import { log } from './logger.js'
import type { ToolCall, ToolDefinition } from './llmClient.js'

const SORTED_DIR = path.resolve(process.cwd(), 'data', 'sorted')

export type TokenRegistry = Map<string, string>

let activeTokenRegistry: TokenRegistry | null = null

export function setActiveTokenRegistry(registry: TokenRegistry | null): void {
  activeTokenRegistry = registry
}

function resolveTokens(tokens: string[]): string[] {
  if (!activeTokenRegistry || tokens.length === 0) return tokens
  return tokens.map((t) => activeTokenRegistry?.get(t) ?? t)
}

function tokenForMessageId(id: string): string {
  if (!activeTokenRegistry) return id
  for (const [token, messageId] of activeTokenRegistry) {
    if (messageId === id) return token
  }
  return id
}

export function sortedFileName(chatJid: string): string {
  const safeChat = chatJid.replace(/[^a-zA-Z0-9]/g, '_')
  return `${safeChat}_${Date.now()}.txt`
}

export function parseSortedHeaders(raw: string): { projectId: string; chatJid: string } {
  let projectId = ''
  let chatJid = ''
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim()
    if (!t.startsWith('@')) continue
    const eq = t.indexOf('=')
    const sp = t.indexOf(' ')
    let tag = ''
    let value = ''
    if (eq === -1 && sp === -1) {
      tag = t.slice(1).trim()
    } else if (eq !== -1 && (sp === -1 || eq < sp)) {
      tag = t.slice(1, eq).trim()
      value = t.slice(eq + 1).trim()
    } else {
      tag = t.slice(1, sp).trim()
      value = t.slice(sp + 1).trim()
    }
    if (tag.toLowerCase() === 'project' && !projectId) projectId = value
    else if (tag.toLowerCase() === 'chat' && !chatJid) chatJid = value
  }
  return { projectId, chatJid }
}

function findExistingFile(chatJid: string): string | null {
  if (!existsSync(SORTED_DIR)) return null
  let best: string | null = null
  let bestMtime = -1
  for (const file of readdirSync(SORTED_DIR)) {
    if (!file.endsWith('.txt')) continue
    try {
      const filePath = path.join(SORTED_DIR, file)
      const { chatJid: fChat } = parseSortedHeaders(readFileSync(filePath, 'utf-8'))
      if (fChat !== chatJid) continue
      const mtime = statSync(filePath).mtimeMs
      if (mtime > bestMtime) {
        best = file
        bestMtime = mtime
      }
    } catch {
      /* skip unreadable files */
    }
  }
  return best
}

function writeSortedFile(chatJid: string, messageIds: string[]): string {
  mkdirSync(SORTED_DIR, { recursive: true })
  const existing = findExistingFile(chatJid)
  const filename = existing ?? sortedFileName(chatJid)
  const filePath = path.join(SORTED_DIR, filename)
  let projectLine = '@project'
  if (existing) {
    const currentProject = parseSortedHeaders(readFileSync(filePath, 'utf-8')).projectId
    if (currentProject) projectLine = `@project ${currentProject}`
  }
  const lines = [projectLine, `@chat ${chatJid}`, ...messageIds]
  writeFileSync(filePath, lines.join('\n'), 'utf-8')
  log.info('llm', `wrote sorted file: ${filename} (${messageIds.length} messages)`)
  return filename
}

function readSortedIds(chatJid: string): string[] {
  const filename = findExistingFile(chatJid)
  if (!filename) return []
  const raw = readFileSync(path.join(SORTED_DIR, filename), 'utf-8')
  return raw
    .split(/\r?\n/)
    .filter(Boolean)
    .filter((l) => !l.trim().startsWith('@') && !l.trim().startsWith('#'))
    .map((l) => l.trim())
}

function readSortedFile(args: { projectId?: unknown; chatJid: unknown }) {
  const chatJid = typeof args.chatJid === 'string' && args.chatJid.trim() ? args.chatJid.trim() : ''
  if (!chatJid) {
    return { success: false, error: 'chatJid is required' }
  }
  const filename = findExistingFile(chatJid)
  if (!filename) {
    return { success: true, exists: false, chatJid, note: 'no sorted file exists for this chat yet' }
  }
  const raw = readFileSync(path.join(SORTED_DIR, filename), 'utf-8')
  const { projectId } = parseSortedHeaders(raw)
  const messageIds = readSortedIds(chatJid)
  const tokens = messageIds.map((id) => tokenForMessageId(id))
  return { success: true, exists: true, chatJid, file: filename, projectId, messageIds, tokens, content: raw }
}

function sanitizeList(list: unknown): string[] {
  if (!Array.isArray(list)) return []
  return list.filter((x): x is string => typeof x === 'string' && x.length > 0)
}

function setSortedMessages(args: { projectId?: unknown; projectName?: unknown; chatJid: unknown; messageIds: unknown }) {
  const chatJid = typeof args.chatJid === 'string' && args.chatJid.trim() ? args.chatJid.trim() : ''
  const messageIds = resolveTokens(sanitizeList(args.messageIds))
  if (!chatJid) {
    return { success: false, error: 'chatJid is required' }
  }
  const file = writeSortedFile(chatJid, messageIds)
  return { success: true, chatJid, file, messageIds }
}

function addSortedMessages(args: { projectId?: unknown; chatJid: unknown; messageIds: unknown }) {
  const chatJid = typeof args.chatJid === 'string' && args.chatJid.trim() ? args.chatJid.trim() : ''
  const messageIds = resolveTokens(sanitizeList(args.messageIds))
  if (!chatJid || messageIds.length === 0) {
    return { success: false, error: 'chatJid and at least one messageId are required' }
  }
  const existing = new Set(readSortedIds(chatJid))
  const added: string[] = []
  for (const id of messageIds) {
    if (!existing.has(id)) {
      existing.add(id)
      added.push(id)
    }
  }
  if (added.length > 0) {
    const file = writeSortedFile(chatJid, [...existing])
    return { success: true, chatJid, file, added, total: existing.size, messageIds: [...existing] }
  }
  return { success: true, added, total: existing.size }
}

function removeSortedMessages(args: { projectId?: unknown; chatJid: unknown; messageIds: unknown }) {
  const chatJid = typeof args.chatJid === 'string' && args.chatJid.trim() ? args.chatJid.trim() : ''
  const messageIds = resolveTokens(sanitizeList(args.messageIds))
  if (!chatJid || messageIds.length === 0) {
    return { success: false, error: 'chatJid and at least one messageId are required' }
  }
  const target = new Set(messageIds)
  const remaining = readSortedIds(chatJid).filter((id) => !target.has(id))
  const file = writeSortedFile(chatJid, remaining)
  return { success: true, chatJid, file, remaining }
}

export const SORTED_TOOLS: ToolDefinition[] = [
  {
    type: 'function',
function: {
        name: 'setSortedMessages',
        description: 'Replace the entire sorted message list for a chat. The file is written with @chat and an empty @project placeholder; the user assigns the Firebase project later in the UI. projectId is ignored and may be omitted. Pass bubble tokens in messageIds (the server maps them to ids).',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: 'Ignored — leave empty or omit. The user assigns the Firebase project later.' },
            chatJid: { type: 'string', description: 'WhatsApp chat jid (the one you were given for this chat)' },
            messageIds: { type: 'array', items: { type: 'string' }, description: 'Complete list of bubble tokens to keep for this chat' },
          },
          required: ['chatJid', 'messageIds'],
        },
      },
  },
  {
    type: 'function',
function: {
        name: 'addSortedMessages',
        description: 'Add bubble tokens to a chat\'s sorted file. Creates the file (with an empty @project placeholder) if it does not exist. Already-present messages are skipped. projectId is ignored and may be omitted.',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: 'Ignored — leave empty or omit.' },
            chatJid: { type: 'string', description: 'WhatsApp chat jid (the one you were given for this chat)' },
            messageIds: { type: 'array', items: { type: 'string' }, description: 'Bubble tokens to add' },
          },
          required: ['chatJid', 'messageIds'],
        },
      },
  },
  {
    type: 'function',
function: {
        name: 'readSortedFile',
        description: 'Read the current sorted message list for a chat. Returns the parsed projectId, the stored messageIds, the bubble tokens (in the "tokens" field), and the full raw file content. Use the "tokens" field to refer back to bubbles. projectId is ignored and may be omitted.',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: 'Ignored — leave empty or omit.' },
            chatJid: { type: 'string', description: 'WhatsApp chat jid (the one you were given for this chat)' },
          },
          required: ['chatJid'],
        },
      },
  },
  {
    type: 'function',
function: {
        name: 'removeSortedMessages',
        description: 'Remove bubble tokens from a chat\'s sorted file. If no messages remain, the sorted file is emptied. projectId is ignored and may be omitted.',
        parameters: {
          type: 'object',
          properties: {
            projectId: { type: 'string', description: 'Ignored — leave empty or omit.' },
            chatJid: { type: 'string', description: 'WhatsApp chat jid (the one you were given for this chat)' },
            messageIds: { type: 'array', items: { type: 'string' }, description: 'Bubble tokens to remove' },
          },
          required: ['chatJid', 'messageIds'],
        },
      },
  },
]

export async function executeToolCall(toolCall: ToolCall): Promise<string> {
  const name = toolCall.function?.name
  let args: Record<string, unknown> = {}
  try {
    args = JSON.parse(toolCall.function?.arguments || '{}')
  } catch {
    return JSON.stringify({ success: false, error: 'invalid tool arguments JSON' })
  }

  let result: unknown
  switch (name) {
    case 'setSortedMessages':
      result = setSortedMessages(args)
      break
    case 'addSortedMessages':
      result = addSortedMessages(args)
      break
    case 'removeSortedMessages':
      result = removeSortedMessages(args)
      break
    case 'readSortedFile':
      result = readSortedFile(args)
      break
    default:
      result = { success: false, error: `unknown tool: ${name}` }
  }

  log.info('llm', `tool call ${name} -> ${JSON.stringify(result)}`)
  return JSON.stringify(result)
}