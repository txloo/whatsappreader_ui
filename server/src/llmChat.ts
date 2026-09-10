import { writeFileSync, renameSync, mkdirSync, readdirSync, readFileSync, existsSync, rmSync, statSync } from 'node:fs'
import path from 'node:path'
import { callLLM, type LLMMessage } from './llmClient.js'
import { SORTED_TOOLS, executeToolCall, setActiveTokenRegistry, sortedFileName, parseSortedHeaders, type TokenRegistry } from './llmTools.js'
import { MAX_CODE_WORDS, tokenFor } from './wordCodes.js'
import type { MemoryStore } from './memoryStore.js'
import { normalizeMessage, type NormalizedMessage } from './normalize.js'
import { log } from './logger.js'

export interface LLMChatResponse {
  reply: string
  sorted: SortedProject[]
  messageCount?: number
  range?: { from?: number; to?: number }
}

export interface SortedProject {
  projectId: string
  projectName: string
  chatJid: string
  messageIds: string[]
  file: string
}

export interface SortedMessages {
  projectId: string
  projectName: string
  chatJid: string
  messageIds: string[]
  file: string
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

const SORTED_DIR = path.resolve(process.cwd(), 'data', 'sorted')
const SESSIONS_DIR = path.resolve(process.cwd(), 'data', 'llm')
const WELCOME: LLMMessage = {
  role: 'assistant',
  content: "Hi! I can help you sort WhatsApp messages by project. Select a starred chat, then tell me how to categorize the messages.",
}

interface BatchContext {
  batchIdx: number
  context: string
  count: number
  fromTs?: number
  toTs?: number
}

function sessionFilePath(sessionId: string): string {
  return path.join(SESSIONS_DIR, `${sessionId}.json`)
}

function getSession(sessionId: string): LLMMessage[] {
  const filePath = sessionFilePath(sessionId)
  if (existsSync(filePath)) {
    try {
      const parsed = JSON.parse(readFileSync(filePath, 'utf-8')) as LLMMessage[]
      if (Array.isArray(parsed)) return parsed
    } catch {
      /* fall through to fresh session */
    }
  }
  return [WELCOME]
}

function saveSession(sessionId: string, history: LLMMessage[]): void {
  mkdirSync(SESSIONS_DIR, { recursive: true })
  const filePath = sessionFilePath(sessionId)
  const tmpPath = `${filePath}.tmp`
  writeFileSync(tmpPath, JSON.stringify(history, null, 2), 'utf-8')
  renameSync(tmpPath, filePath)
}

function* inRangeMessages(
  store: MemoryStore,
  chatJid: string,
  fromTs?: number,
  toTs?: number
): Generator<NormalizedMessage> {
  const raw = store.getAllMessages(chatJid)
  for (const msg of raw) {
    const norm = normalizeMessage(msg)
    if (!norm) continue
    if (fromTs !== undefined && norm.ts < fromTs) continue
    if (toTs !== undefined && norm.ts > toTs) continue
    yield norm
  }
}

export function countMessagesInRange(
  store: MemoryStore,
  chatJid: string,
  fromTs?: number,
  toTs?: number
): number {
  let count = 0
  for (const _msg of inRangeMessages(store, chatJid, fromTs, toTs)) count++
  return count
}

function collectMessagesInRange(
  store: MemoryStore,
  chatJid: string,
  fromTs?: number,
  toTs?: number
): NormalizedMessage[] {
  return [...inRangeMessages(store, chatJid, fromTs, toTs)]
}

/**
 * Build the context lines for one batch of messages, assigning each bubble a
 * globally-unique token (e.g. B1-amber) and recording the token -> messageId
 * mapping into the provided registry.
 */
function buildBatchContext(
  batch: NormalizedMessage[],
  batchIdx: number,
  registry: TokenRegistry
): { context: string; count: number } {
  const lines: string[] = []
  for (let j = 0; j < batch.length; j++) {
    const norm = batch[j]
    const token = tokenFor(batchIdx, j) ?? norm.id
    registry.set(token, norm.id)
    const sender = norm.fromMe ? '(me)' : norm.participant ? norm.participant.split('@')[0] : 'unknown'
    const date = new Date(norm.ts * 1000).toISOString()
    lines.push(`[${token}] ${date} ${sender}: ${norm.text || `(${norm.type})`}`)
  }
  return { context: lines.join('\n'), count: batch.length }
}

function buildSystemPrompt(
  messagesContext: string,
  projects: { id: string; name: string }[],
  chatName: string,
  chatJid: string,
  count: number,
  batchIdx: number,
  totalBatches: number,
  range?: { from?: string; to?: string }
): string {
  const projectList = projects.map((p) => `- ${p.name} (id: ${p.id})`).join('\n')
  const rangeNote =
    range && (range.from || range.to)
      ? ` (filtered date range: ${range.from ?? '…'} → ${range.to ?? '…'})`
      : ''
  const batchNote =
    totalBatches > 1 ? ` (batch ${batchIdx + 1} of ${totalBatches})` : ''
  return [
    'You are a WhatsApp message categorization assistant.',
    'You help the user sort messages from a group chat by project.',
    '',
    'The chat you are working on:',
    `  name: ${chatName}`,
    `  JID: ${chatJid}`,
    '',
    'Available projects (from Firebase):',
    projectList || '(no projects found)',
    '',
    `Messages from chat "${chatName}"${rangeNote}${batchNote}:`,
    messagesContext || '(no messages)',
    '',
    'Each chat bubble is identified by a unique code word in brackets, e.g. [B1-amber].',
    'You MUST reference bubbles by their exact token (the bracketed code word), never by raw message ids.',
    totalBatches > 1
      ? `Only the tokens in this batch (${batchIdx + 1} of ${totalBatches}) are valid right now — ignore tokens from other batches.`
      : 'Use the tokens shown above to reference bubbles.',
    '',
    'You have tools to write sorted files directly:',
    '- setSortedMessages(chatJid, messageIds): replace the entire sorted file for a chat (pass bubble tokens)',
    '- addSortedMessages(chatJid, messageIds): add bubble tokens to a chat\'s sorted file',
    '- removeSortedMessages(chatJid, messageIds): remove bubble tokens from a chat\'s sorted file',
    '- readSortedFile(chatJid): read the current sorted file\'s contents; tokens are shown in the "tokens" field',
    '',
    'The chat JID is the value given to you — never ask the user for it, never ask which chat to use.',
    'Use a placeholder for projectId (it is not yet assigned); the user assigns the real Firebase project later in the UI. Never ask the user for a project id.',
    'Prefer calling these tools when categorizing/sorting — the tool call itself updates the sorted files on disk.',
    'Sorted files are written with @chat and an empty @project placeholder; the user assigns the Firebase project later in the UI.',
    'You can verify what is currently stored by calling readSortedFile(chatJid); if the user reports a count mismatch, read the file and compare its stored tokens against the chat log above.',
    'You can also respond with the JSON block below if you prefer; the server writes files from it:',
    '```json',
    JSON.stringify({
      categorizations: [{ projectId: '', projectName: '', chatJid: 'the chat jid you were given', messageIds: ['B1-amber'] }],
      summary: 'Brief explanation of categorization decisions',
    }, null, 2),
    '```',
    '',
    'Rules:',
    '- You have a maximum of 3 tool-call rounds per turn — make every tool call you need in a single response, do the full categorization, and finish; do not call tools one per round and wait for a reply',
    '- Ignore system/protocol messages entirely (e.g. protocolMessage, senderKeyDistributionMessage, and any entry shown as "(type)" with no real text) — never categorize, count, or mention them',
    '- Only categorize real text messages',
    '- A message can belong to at most one project',
    '- If a message doesn\'t fit any project, mention it in the summary',
    '- Keep categorizations focused — the user defines what each project is',
    '- Always include the chat JID you were given in every categorisation; leave projectId empty',
    '- Always reference bubbles by their bracketed token, never by a raw message id',
    '- For general conversation (not categorization), respond normally',
  ].join('\n')
}

function buildBatchIndexPrompt(
  batches: { batchIdx: number; count: number }[],
  chatName: string,
  chatJid: string,
  projects: { id: string; name: string }[],
  userMessage: string
): string {
  const projectList = projects.map((p) => `- ${p.name} (id: ${p.id})`).join('\n')
  const batchList = batches
    .map((b) => `- batch ${b.batchIdx + 1}: ${b.count} bubbles, tokens B${b.batchIdx + 1}-...`)
    .join('\n')
  return [
    'You are a WhatsApp message categorization assistant.',
    `The chat is "${chatName}" (JID: ${chatJid}).`,
    '',
    'Available projects (from Firebase):',
    projectList || '(no projects found)',
    '',
    'The messages are split into batches of up to 500 bubbles each. Here is the batch index (NO message text is shown yet):',
    batchList,
    '',
    'The user then asks the assistant to categorize each batch bubble-by-bubble. For now, acknowledge the plan.',
    'Acknowledge how many batches there are and that you will sort each batch by project when its bubbles are shown.',
    'Do not write any sorted files yet.',
    'Each batch gives you a limited number of tool-call rounds (maximum 3), so plan to categorize each batch fully in a single pass.',
    '',
    `User request: ${userMessage}`,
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
  const results: SortedProject[] = []

  for (const cat of categorizations) {
    if (!cat.projectId || !cat.messageIds?.length) continue

    const filename = sortedFileName(chatJid)
    const lines = [
      '@project',
      `@chat ${chatJid}`,
      ...cat.messageIds,
    ]
    writeFileSync(path.join(SORTED_DIR, filename), lines.join('\n'), 'utf-8')
    log.info('llm', `wrote sorted file: ${filename} (${cat.messageIds.length} messages)`)

    results.push({
      projectId: '',
      projectName: '',
      chatJid,
      messageIds: cat.messageIds,
      file: filename,
    })
  }

  return results
}

const MAX_TOOL_ROUNDS = 3

function recordResponse(
  sessionId: string,
  history: LLMMessage[],
  content: string,
  onResponse?: (content: string) => void
): void {
  history.push({ role: 'assistant', content })
  saveSession(sessionId, history)
  onResponse?.(content)
}

/**
 * Run the tool-call loop for a given LLM message list and return the final
 * assistant reply plus any sorted files written via tools.
 */
async function runToolLoop(
  llmMessages: LLMMessage[],
  sessionId: string,
  history: LLMMessage[],
  onResponse?: (content: string) => void
): Promise<{ reply: string; sorted: SortedProject[] }> {
  let result = await callLLM(llmMessages, sessionId, { tools: SORTED_TOOLS })
  recordResponse(sessionId, history, result.content, onResponse)
  let lastContent = result.content
  let round = 0
  const sorted: SortedProject[] = []

  while (result.toolCalls.length > 0 && round < MAX_TOOL_ROUNDS) {
    const assistantMsg: LLMMessage = {
      role: 'assistant',
      content: result.content || null,
      tool_calls: result.toolCalls,
    }
    const toolMessages: LLMMessage[] = []
    for (const toolCall of result.toolCalls) {
      const output = await executeToolCall(toolCall)
      let parsed: Record<string, unknown> = {}
      try {
        parsed = JSON.parse(output) as Record<string, unknown>
      } catch {
        /* tool returned non-JSON */
      }
      if (parsed.success && typeof parsed.file === 'string') {
        sorted.push({
          projectId: '',
          projectName: '',
          chatJid: typeof parsed.chatJid === 'string' ? parsed.chatJid : '',
          messageIds: Array.isArray(parsed.messageIds) ? (parsed.messageIds as string[]) : [],
          file: parsed.file as string,
        })
      }
      toolMessages.push({
        role: 'tool',
        tool_call_id: toolCall.id,
        content: output,
      })
    }
    llmMessages.push(assistantMsg, ...toolMessages)
    result = await callLLM(llmMessages, sessionId, { tools: SORTED_TOOLS })
    recordResponse(sessionId, history, result.content, onResponse)
    lastContent = result.content
    round++
  }

  return { reply: lastContent || 'Done.', sorted }
}

function rangeFor(
  fromTs?: number,
  toTs?: number
): { from?: string; to?: string } | undefined {
  return fromTs !== undefined || toTs !== undefined
    ? {
        from: fromTs !== undefined ? new Date(fromTs * 1000).toISOString() : undefined,
        to: toTs !== undefined ? new Date(toTs * 1000).toISOString() : undefined,
      }
    : undefined
}

export async function chat(
  sessionId: string,
  userMessage: string,
  chatJid: string,
  store: MemoryStore,
  projects: { id: string; name: string }[],
  fromTs?: number,
  toTs?: number,
  onResponse?: (content: string) => void
): Promise<LLMChatResponse> {
  const chatName = store.getChat(chatJid)?.name ?? chatJid
  const range = rangeFor(fromTs, toTs)
  const all = collectMessagesInRange(store, chatJid, fromTs, toTs)

  // Split into batches of MAX_CODE_WORDS.
  const batches: NormalizedMessage[][] = []
  for (let i = 0; i < all.length; i += MAX_CODE_WORDS) {
    batches.push(all.slice(i, i + MAX_CODE_WORDS))
  }

  // Global token registry (token -> real messageId) spanning all batches.
  const registry = new Map<string, string>()
  const batchContexts: BatchContext[] = batches.map((batch, batchIdx) => {
    const { context, count } = buildBatchContext(batch, batchIdx, registry)
    return { batchIdx, context, count, fromTs, toTs }
  })
  const totalBatches = batches.length

  const history = getSession(sessionId)
  history.push({ role: 'user', content: userMessage })

  let reply: string
  let sorted: SortedProject[]
  const wroteFiles: string[] = []

  if (totalBatches === 0) {
    reply = 'Done.'
    sorted = []
  } else if (totalBatches === 1) {
    // Single-batch: keep existing conversation flow but use tokens.
    setActiveTokenRegistry(registry)
    try {
      const systemPrompt = buildSystemPrompt(
        batchContexts[0].context,
        projects,
        chatName,
        chatJid,
        batchContexts[0].count,
        0,
        1,
        range
      )
      const llmMessages: LLMMessage[] = [
        { role: 'system', content: systemPrompt },
        ...history.filter((m) => m.role !== 'system'),
      ]
      const out = await runToolLoop(llmMessages, sessionId, history, onResponse)
      reply = out.reply
      sorted = out.sorted
      wroteFiles.push(...out.sorted.map((s) => s.file))

      const output = parseLLMOutput(reply)
      if (output?.categorizations?.length) {
        const written = writeSortedFiles(output.categorizations.map((c) => ({
          ...c,
          messageIds: c.messageIds.map((t) => registry.get(t) ?? t),
        })), chatJid)
        sorted = [...sorted, ...written]
        wroteFiles.push(...written.map((w) => w.file))
      }
    } finally {
      setActiveTokenRegistry(null)
    }
  } else {
    // Multi-batch: plan pass + isolated per-batch categorization.
    setActiveTokenRegistry(registry)
    try {
      // Phase 1 — planning: a single call with the compact batch index (no
      // bubble text) so the LLM understands the shape and confirms the plan
      // before any per-batch categorization. This does not write files.
      const planIndexLine = buildBatchIndexPrompt(
        batchContexts.map((bc) => ({ batchIdx: bc.batchIdx, count: bc.count })),
        chatName,
        chatJid,
        projects,
        userMessage
      )
      const planResult = await callLLM(
        [{ role: 'user', content: planIndexLine }],
        sessionId
      )
      const planReply = planResult.content || 'Understood.'
      recordResponse(sessionId, history, planReply, onResponse)

      // Build an isolated conversation carrying only the user request and the
      // plan acknowledgement (never the previous batches' full bubble text).
      const isolatedConversation: LLMMessage[] = history.filter(
        (m) => m.role !== 'system' && m.role !== 'tool'
      )

      sorted = []
      const perBatchReplies: string[] = []
      for (let b = 0; b < totalBatches; b++) {
        const bc = batchContexts[b]
        const systemPrompt = buildSystemPrompt(
          bc.context,
          projects,
          chatName,
          chatJid,
          bc.count,
          b,
          totalBatches,
          range
        )
        // Build an isolated conversation carrying only the user request and the
        // plan acknowledgement — no previous batches' full bubble text.
        const llmMessages: LLMMessage[] = [
          { role: 'system', content: systemPrompt },
          ...isolatedConversation,
        ]
        const out = await runToolLoop(llmMessages, sessionId, history, onResponse)
        perBatchReplies.push(`Batch ${b + 1}/${totalBatches}: ${out.reply || '(no reply)'}`)
        sorted = sorted.concat(out.sorted)
        wroteFiles.push(...out.sorted.map((s) => s.file))
      }

      reply = perBatchReplies.join('\n\n')

      const output = parseLLMOutput(reply)
      if (output?.categorizations?.length) {
        const written = writeSortedFiles(
          output.categorizations.map((c) => ({
            ...c,
            messageIds: c.messageIds.map((t) => registry.get(t) ?? t),
          })),
          chatJid
        )
        sorted = [...sorted, ...written]
        wroteFiles.push(...written.map((w) => w.file))
      }
    } finally {
      setActiveTokenRegistry(null)
    }
  }

  const fileNote = wroteFiles.length
    ? `\n\nSorted files:\n${[...new Set(wroteFiles)].map((f) => `- ${f}`).join('\n')}`
    : ''
  const lastMsg = history[history.length - 1]
  if (lastMsg?.role === 'assistant' && lastMsg.content === reply) {
    if (fileNote) lastMsg.content = reply + fileNote
  } else {
    history.push({ role: 'assistant', content: reply + fileNote })
  }
  saveSession(sessionId, history)

  // Sorted file entries written via tools already contain real ids (resolved in
  // llmTools). Deduplicate by file.
  const seenFiles = new Set<string>()
  sorted = sorted.filter((s) => {
    if (seenFiles.has(s.file)) return false
    seenFiles.add(s.file)
    return true
  })

  return { reply, sorted, messageCount: all.length, range }
}

export function clearHistory(sessionId: string): void {
  try {
    rmSync(sessionFilePath(sessionId), { force: true })
    log.info('llm', `cleared history for session ${sessionId}`)
  } catch {
    /* ignore */
  }
}

export function readSessionHistory(sessionId: string): LLMMessage[] {
  return getSession(sessionId)
}

export function readSortedFiles(): SortedMessages[] {
  if (!existsSync(SORTED_DIR)) return []

  const files = readdirSync(SORTED_DIR)
    .filter((f) => f.endsWith('.txt'))

  const byKey = new Map<string, SortedMessages & { mtime: number }>()

  for (const file of files) {
    try {
      const filePath = path.join(SORTED_DIR, file)
      const raw = readFileSync(filePath, 'utf-8')
      const { projectId, chatJid } = parseSortedHeaders(raw)
      const messageIds = raw
        .split(/\r?\n/)
        .filter((l) => {
          const t = l.trim()
          return t && !t.startsWith('@') && !t.startsWith('#')
        })
        .map((l) => l.trim())

      if (messageIds.length) {
        const key = `${projectId}::${chatJid}`
        const existing = byKey.get(key)
        const stat = statSync(filePath)
        if (!existing || stat.mtimeMs > existing.mtime) {
          byKey.set(key, {
            projectId,
            projectName: projectId,
            chatJid,
            messageIds,
            file,
            mtime: stat.mtimeMs,
          })
        }
      }
    } catch {
      /* skip invalid files */
    }
  }

  return [...byKey.values()].map(({ mtime: _mtime, ...rest }) => rest)
}

export function deleteSortedFile(projectId: string, chatJid: string): number {
  if (!existsSync(SORTED_DIR)) return 0
  let removed = 0
  for (const file of readdirSync(SORTED_DIR)) {
    if (!file.endsWith('.txt')) continue
    const filePath = path.join(SORTED_DIR, file)
    try {
      const { projectId: fProject, chatJid: fChat } = parseSortedHeaders(readFileSync(filePath, 'utf-8'))
      if (fProject !== projectId || fChat !== chatJid) continue
      rmSync(filePath, { force: true })
      removed++
      log.info('llm', `deleted sorted file: ${file}`)
    } catch {
      /* skip unreadable files */
    }
  }
  return removed
}

export function updateSortedProject(projectId: string, chatJid: string, newProjectId: string): number {
  if (!existsSync(SORTED_DIR)) return 0
  let updated = 0
  for (const file of readdirSync(SORTED_DIR)) {
    if (!file.endsWith('.txt')) continue
    const filePath = path.join(SORTED_DIR, file)
    try {
      const raw = readFileSync(filePath, 'utf-8')
      const { projectId: fProject, chatJid: fChat } = parseSortedHeaders(raw)
      if (fProject !== projectId || fChat !== chatJid) continue

      const lines = raw.split(/\r?\n/)
      let projectIdx = -1
      for (let i = 0; i < lines.length; i++) {
        const t = lines[i].trim()
        if (!t.startsWith('@')) continue
        if (/^@project\b/.test(t)) {
          projectIdx = i
        }
        break
      }

      const newLine = newProjectId ? `@project ${newProjectId}` : '@project'
      if (projectIdx === -1) {
        if (!newProjectId) continue
        lines.unshift(newLine)
      } else {
        lines[projectIdx] = newLine
      }
      writeFileSync(filePath, lines.join('\n'), 'utf-8')
      updated++
      log.info('llm', `updated @project of ${file} -> ${newProjectId || '(empty)'}`)
    } catch {
      /* skip unreadable files */
    }
  }
  return updated
}
