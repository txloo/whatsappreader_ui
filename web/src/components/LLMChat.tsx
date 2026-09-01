import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import type { LLMChatResponse, NormalizedMessage, SortedMessages, LLMUploadResult } from '../types'
import { formatDate, formatTime, shortNumber } from '../utils'

interface LLMMessageView {
  role: 'user' | 'assistant'
  content: string
  sorted?: { projectName: string; count: number }[]
}

interface StarredChatOption {
  jid: string
  name: string
}

function dateKey(ts: number): string {
  if (!ts) return 'unknown'
  return new Date(ts * 1000).toDateString()
}

function SortedReadingView({ projects }: { projects: SortedMessages[] }) {
  if (projects.length === 0) {
    return (
      <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">
        No sorted messages yet. Use the Conversation tab to categorize messages.
      </div>
    )
  }

  return (
    <div className="flex-1 overflow-y-auto py-3 px-3">
      {projects.map((project) => (
        <div key={project.projectId} className="mb-6">
          <div className="flex items-center justify-between px-1 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-emerald-300 uppercase tracking-wide">
                {project.projectName}
              </span>
              <span className="text-[10px] text-slate-500">{project.projectId}</span>
            </div>
            <span className="text-[10px] text-slate-500">{project.messages.length} messages</span>
          </div>
          <div className="rounded-xl border border-slate-800 overflow-hidden">
            {project.messages.map((m, i) => {
              const showDate = i === 0 || dateKey(m.ts) !== dateKey(project.messages[i - 1].ts)
              return (
                <div key={m.id}>
                  {showDate && (
                    <div className="flex justify-center my-2">
                      <span className="px-3 py-0.5 rounded-full bg-slate-800/80 text-slate-400 text-[10px]">
                        {formatDate(m.ts)}
                      </span>
                    </div>
                  )}
                  <div className={`flex ${m.fromMe ? 'justify-end' : 'justify-start'} px-3 my-1`}>
                    <div
                      className={`max-w-[80%] rounded-2xl px-3 py-1.5 shadow ${
                        m.fromMe
                          ? 'bg-emerald-700 text-emerald-50 rounded-br-sm'
                          : 'bg-slate-800 text-slate-100 rounded-bl-sm'
                      }`}
                    >
                      {!m.fromMe && m.participant && (
                        <div className="text-[11px] font-medium text-cyan-300 mb-0.5">
                          {shortNumber(m.participant)}
                        </div>
                      )}
                      <div className="text-sm whitespace-pre-wrap break-words">
                        {m.text || `(${m.type})`}
                      </div>
                      <div className={`text-[10px] mt-0.5 ${m.fromMe ? 'text-emerald-200/70' : 'text-slate-400'}`}>
                        {formatTime(m.ts)}
                      </div>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}

export function LLMChat() {
  const [subTab, setSubTab] = useState<'conversation' | 'sorted'>('conversation')
  const [starredChats, setStarredChats] = useState<StarredChatOption[]>([])
  const [chatJid, setChatJid] = useState('')
  const [messages, setMessages] = useState<LLMMessageView[]>([])
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [sorted, setSorted] = useState<SortedMessages[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadResults, setUploadResults] = useState<LLMUploadResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const refreshSorted = useCallback(() => {
    api.llmSorted().then(({ projects }) => setSorted(projects)).catch(() => {})
  }, [])

  useEffect(() => {
    api.llmStarredChats().then(({ chats }) => {
      setStarredChats(chats)
      if (chats.length > 0) setChatJid(chats[0].jid)
    }).catch(() => {})
    refreshSorted()
  }, [refreshSorted])

  async function send() {
    const text = input.trim()
    if (!text || sending || !chatJid) return
    setSending(true)
    setError(null)
    const userMsg = { role: 'user' as const, content: text }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    try {
      const res: LLMChatResponse = await api.llmChat(text, chatJid)
      const assistantMsg: LLMMessageView = {
        role: 'assistant',
        content: res.reply,
        sorted: res.sorted.map((s) => ({ projectName: s.projectName, count: s.messageIds.length })),
      }
      setMessages((prev) => [...prev, assistantMsg])
      if (res.sorted.length) refreshSorted()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setMessages((prev) => [...prev, { role: 'assistant', content: 'Sorry, the LLM request failed.' }])
    } finally {
      setSending(false)
    }
  }

  async function clearHistory() {
    setMessages([])
    setError(null)
    try {
      await api.llmClear()
    } catch {
      /* ignore */
    }
  }

  async function upload() {
    if (uploading) return
    setUploading(true)
    setError(null)
    setUploadResults(null)
    try {
      const { results } = await api.llmUpload()
      setUploadResults(results)
      refreshSorted()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setUploading(false)
    }
  }

  return (
    <div className="flex-1 flex flex-col min-w-0 min-h-0 bg-slate-950">
      <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-900/60 border-b border-slate-800 text-xs">
        <select
          value={chatJid}
          onChange={(e) => setChatJid(e.target.value)}
          className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        >
          {starredChats.length === 0 && <option value="">No starred chats</option>}
          {starredChats.map((c) => (
            <option key={c.jid} value={c.jid}>
              {c.name}
            </option>
          ))}
        </select>

        <div className="flex items-center gap-1 ml-2">
          <button
            onClick={() => setSubTab('conversation')}
            className={`px-2 py-1 rounded text-xs ${
              subTab === 'conversation' ? 'bg-emerald-600/30 text-emerald-200' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            Conversation
          </button>
          <button
            onClick={() => setSubTab('sorted')}
            className={`px-2 py-1 rounded text-xs ${
              subTab === 'sorted' ? 'bg-emerald-600/30 text-emerald-200' : 'text-slate-400 hover:bg-slate-800'
            }`}
          >
            Sorted ({sorted.length})
          </button>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {subTab === 'conversation' && (
            <button
              onClick={upload}
              disabled={uploading || sorted.length === 0}
              className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/40 text-xs font-medium text-emerald-300 disabled:opacity-40"
              title="Upload all sorted messages to Firebase"
            >
              {uploading ? 'Uploading…' : 'Upload to Firebase'}
            </button>
          )}
          <button
            onClick={clearHistory}
            disabled={messages.length === 0}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 disabled:opacity-40"
          >
            Clear
          </button>
        </div>
      </div>

      {subTab === 'sorted' ? (
        <>
          <SortedReadingView projects={sorted} />
          {uploadResults && (
            <div className="px-3 py-2 border-t border-slate-800 text-[11px] text-emerald-300 flex flex-col gap-1">
              {uploadResults.map((r) => (
                <span key={r.projectId}>
                  {r.projectId}: {r.uploaded} uploaded · {r.skipped} skipped
                </span>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="flex-1 flex min-h-0">
            <div className="flex-1 min-w-0 flex flex-col">
              <div className="flex-1 overflow-y-auto py-3 px-3">
                {messages.length === 0 && (
                  <div className="text-center py-16 text-sm text-slate-500">
                    Chat with the LLM to sort messages by project.
                    <br />
                    <span className="text-xs">Select a starred chat, then ask e.g. &quot;Help me sort the messages by project&quot;.</span>
                  </div>
                )}
                {messages.map((m, i) => (
                  <div key={i} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'} my-1`}>
                    <div
                      className={`max-w-[80%] rounded-2xl px-3 py-2 shadow text-sm whitespace-pre-wrap break-words ${
                        m.role === 'user'
                          ? 'bg-emerald-700 text-emerald-50 rounded-br-sm'
                          : 'bg-slate-800 text-slate-100 rounded-bl-sm'
                      }`}
                    >
                      {m.content}
                      {m.sorted && m.sorted.length > 0 && (
                        <div className="mt-2 pt-2 border-t border-white/10 text-[11px] flex flex-col gap-0.5">
                          {m.sorted.map((s) => (
                            <span key={s.projectName} className="text-emerald-300">
                              ✓ {s.projectName}: {s.count} messages
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
                {sending && (
                  <div className="flex justify-start my-1">
                    <div className="max-w-[80%] rounded-2xl px-3 py-2 bg-slate-800 text-slate-300 text-sm">
                      Thinking…
                    </div>
                  </div>
                )}
              </div>
              {error && (
                <div className="px-3 py-2 border-t border-red-800 bg-red-900/20 text-[11px] text-red-300">
                  {error}
                </div>
              )}
              <div className="flex items-center gap-2 px-3 py-2 border-t border-slate-800">
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !e.shiftKey) {
                      e.preventDefault()
                      void send()
                    }
                  }}
                  placeholder={chatJid ? 'Ask the LLM to sort messages…' : 'Select a starred chat first'}
                  disabled={!chatJid || sending}
                  className="flex-1 rounded-lg bg-slate-800 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
                />
                <button
                  onClick={() => void send()}
                  disabled={!input.trim() || !chatJid || sending}
                  className="px-3 py-2 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}
