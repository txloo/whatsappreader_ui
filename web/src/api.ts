import type {
  ChatSummary,
  ExportRange,
  ExportSummary,
  FirebaseProject,
  LogEntry,
  NormalizedMessage,
  StatusResponse,
  TranslationMap,
  LLMChatResponse,
  LLMMessage,
  SortedMessages,
  LLMUploadResult,
} from './types'

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(path)
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

async function postJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

async function deleteJson<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'DELETE',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  if (!res.ok) throw new Error(`${path} -> ${res.status} ${res.statusText}`)
  return res.json() as Promise<T>
}

export const api = {
  status: () => getJson<StatusResponse>('/api/status'),
  logs: () => getJson<{ logs: LogEntry[] }>('/api/logs'),
  chats: () => getJson<{ chats: ChatSummary[] }>('/api/chats'),
  chat: (jid: string) => getJson<ChatSummary>(`/api/chats/${encodeURIComponent(jid)}`),
  messages: (jid: string, limit = 50, before?: number) =>
    getJson<{ messages: NormalizedMessage[]; hasMore: boolean }>(
      `/api/chats/${encodeURIComponent(jid)}/messages?limit=${limit}${
        before !== undefined ? `&before=${before}` : ''
      }`
    ),
  loadOlder: (jid: string) => postJson<{ requested: boolean; reason: string }>(`/api/chats/${encodeURIComponent(jid)}/load-older`),
  refreshGroup: (jid: string) => postJson<{ subject?: string }>(`/api/groups/${encodeURIComponent(jid)}/refresh`),
  starChat: (jid: string, starred: boolean, name?: string) =>
    postJson<{ ok: boolean; starred: boolean }>(`/api/chats/${encodeURIComponent(jid)}/star`, { starred, name }),
  logout: () => postJson<{ ok: boolean }>('/api/logout'),
  login: () => postJson<{ ok: boolean }>('/api/login'),
  setOffline: (on: boolean) => postJson<{ ok: boolean; offline: boolean }>('/api/offline'),
  exportChats: (jids: string[], includeMedia: boolean, projectId?: string, range?: ExportRange) =>
    postJson<{ results: ExportSummary[] }>('/api/export', { jids, includeMedia, projectId, ...range }),
  firebaseProjects: () => getJson<{ configured: boolean; projects: FirebaseProject[] }>('/api/firebase/projects'),
  mediaUrl: (jid: string, msgId: string) =>
    `/api/media/${encodeURIComponent(jid)}/${encodeURIComponent(msgId)}`,
  getTranslations: (jid: string, lang: string) =>
    getJson<{ translations: TranslationMap }>(
      `/api/translations/${encodeURIComponent(jid)}?lang=${lang}`
    ),
  translateMessages: (jid: string, msgIds: string[], texts: string[], lang: string, sourceLang?: string) =>
    postJson<{ translations: TranslationMap }>('/api/translate', { jid, msgIds, texts, lang, sourceLang }),
  translateChat: (jid: string, lang: string, sourceLang?: string) =>
    postJson<{ translations: TranslationMap; count: number }>('/api/translate/chat', { jid, lang, sourceLang }),
  llmChat: (message: string, chatJid: string, sessionId: string, range?: ExportRange) =>
    postJson<LLMChatResponse>('/api/llm/chat', { message, chatJid, sessionId, ...range }),
  llmChatCount: (chatJid: string, range?: ExportRange) =>
    getJson<{ chatJid: string; count: number }>(
      `/api/llm/count?chatJid=${encodeURIComponent(chatJid)}${
        range?.fromTs !== undefined ? `&fromTs=${range.fromTs}` : ''
      }${range?.toTs !== undefined ? `&toTs=${range.toTs}` : ''}`
    ),
  llmClear: (sessionId: string) => deleteJson<{ ok: boolean }>('/api/llm/chat', { sessionId }),
  llmHistory: (sessionId: string) => getJson<{ messages: LLMMessage[] }>(`/api/llm/chat/history?sessionId=${encodeURIComponent(sessionId)}`),
  llmSorted: () => getJson<{ projects: SortedMessages[] }>('/api/llm/sorted'),
  llmDeleteSorted: (projectId: string, chatJid: string) =>
    deleteJson<{ ok: boolean; deleted: number }>(`/api/llm/sorted?projectId=${encodeURIComponent(projectId)}&chatJid=${encodeURIComponent(chatJid)}`),
  llmSetSortedProject: (projectId: string, chatJid: string, newProjectId: string) =>
    postJson<{ ok: boolean; updated: number }>('/api/llm/sorted/project', { projectId, chatJid, newProjectId }),
  llmUpload: () => postJson<{ results: LLMUploadResult[] }>('/api/llm/upload'),
  llmStarredChats: () => getJson<{ chats: { jid: string; name: string }[] }>('/api/llm/starred-chats'),
}
