export type ConnState = 'connecting' | 'qr' | 'open' | 'close'

export interface ConnectionStatus {
  state: ConnState
  qr?: string
  isOnline?: boolean
  isNewLogin?: boolean
  lastDisconnect?: string
  loggedOut?: boolean
  offline?: boolean
  me?: { id: string; name?: string }
}

export interface StoreStats {
  chats: number
  messages: number
  contacts: number
}

export interface StatusResponse {
  status: ConnectionStatus
  connected: boolean
  stats: StoreStats
}

export interface LogEntry {
  time: string
  level: 'trace' | 'debug' | 'info' | 'warn' | 'error' | 'fatal'
  tag: string
  msg: string
  data?: string
}

export interface HistoryEvent {
  chats: number
  contacts: number
  messages: number
  progress: number
  isLatest: boolean
  syncType?: string
}

export interface ChatSummary {
  id: string
  name: string
  isGroup: boolean
  lastMessageTs: number
  unread: number
  preview: string
  type: string
  avatarUrl?: string
  starred?: boolean
}

export interface NormalizedMessage {
  id: string
  remoteJid: string
  participant?: string
  fromMe: boolean
  ts: number
  type: string
  text: string
  mediaFile?: string
}

export interface ExportFailure {
  msgId: string
  type: string
  reason: string
}

export interface ExportSummary {
  chatId: string
  name: string
  isGroup: boolean
  exportDir: string
  messageCount: number
  media: { total: number; downloaded: number; failed: number }
  failures: ExportFailure[]
  upload?: { total: number; uploaded: number; skipped: number }
  ok: boolean
  error?: string
}

export type ExportStage = 'loading' | 'downloading' | 'writing' | 'uploading' | 'done' | 'error'

export interface FirebaseProject {
  id: string
  name: string
}

export interface ExportRange {
  fromTs?: number
  toTs?: number
}

export interface ExportProgress {
  jid: string
  name: string
  stage: ExportStage
  current?: number
  total?: number
  downloaded?: number
  failed?: number
  error?: string
}

export interface ExportDone {
  results: ExportSummary[]
}

export type TranslationMap = Record<string, string>

export interface TranslateProgress {
  jid: string
  done: number
  total: number
}

export interface LLMChatResponse {
  reply: string
  sorted: SortedProject[]
  messageCount?: number
  range?: { from?: string; to?: string }
}

export interface LLMMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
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
  resolvedCount: number
  messages: (NormalizedMessage | null)[]
  file: string
}

export interface LLMUploadResult {
  projectId: string
  uploaded: number
  skipped: number
}
