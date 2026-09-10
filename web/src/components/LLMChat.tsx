import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { socket } from '../socket'
import type { ExportRange, LLMChatResponse, SortedMessages, LLMUploadResult } from '../types'

interface LLMMessageView {
  role: 'user' | 'assistant'
  content: string
  sorted?: { projectName: string; file?: string; count: number }[]
}

interface StarredChatOption {
  jid: string
  name: string
}

function makeSessionId(): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 8)
  return `ses_whatsapp-reader-${rand}`
}

function deriveRange(fromDate: string, toDate: string): ExportRange {
  const range: ExportRange = {}
  if (fromDate) range.fromTs = Date.parse(`${fromDate}T00:00:00.000Z`) / 1000
  const now = new Date()
  const todayEnd = Date.parse(
    `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T23:59:59.999Z`
  ) / 1000
  range.toTs = toDate ? Date.parse(`${toDate}T23:59:59.999Z`) / 1000 : todayEnd
  return range
}

function historyToView(messages: { role: string; content: string }[]): LLMMessageView[] {
  return messages.map((m) => ({
    role: m.role === 'user' ? 'user' : 'assistant',
    content: m.content,
  }))
}

export function LLMChat() {
  const [starredChats, setStarredChats] = useState<StarredChatOption[]>([])
  const [chatJid, setChatJid] = useState<string>(() => sessionStorage.getItem('llm.chatJid') ?? '')
  const [messages, setMessages] = useState<LLMMessageView[]>([])
  const [input, setInput] = useState<string>(() => sessionStorage.getItem('llm.input') ?? '')
  const [fromDate, setFromDate] = useState<string>(() => sessionStorage.getItem('llm.fromDate') ?? '')
  const [toDate, setToDate] = useState<string>(() => sessionStorage.getItem('llm.toDate') ?? '')
  const [count, setCount] = useState<number | null>(null)
  const [sending, setSending] = useState(false)
  const sendingRef = useRef(false)
  const [sorted, setSorted] = useState<SortedMessages[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadResults, setUploadResults] = useState<LLMUploadResult[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const [sessionId, setSessionId] = useState<string>(() => {
    const existing = sessionStorage.getItem('llm.sessionId')
    if (existing) return existing
    const created = makeSessionId()
    sessionStorage.setItem('llm.sessionId', created)
    return created
  })

  const refreshSorted = useCallback(() => {
    api.llmSorted().then(({ projects }) => setSorted(projects)).catch(() => {})
  }, [])

  useEffect(() => {
    api.llmStarredChats().then(({ chats }) => {
      setStarredChats(chats)
      if (chats.length > 0) {
        const saved = sessionStorage.getItem('llm.chatJid')
        if (saved && chats.some((c) => c.jid === saved)) {
          setChatJid(saved)
        } else {
          setChatJid(chats[0].jid)
        }
      }
    }).catch(() => {})
    refreshSorted()
  }, [refreshSorted])

  useEffect(() => {
    api.llmHistory(sessionId).then(({ messages: history }) => {
      setMessages(historyToView(history))
    }).catch(() => {})
  }, [sessionId])

  useEffect(() => {
    const handler = (payload: { sessionId?: string; content?: string }) => {
      if (payload.sessionId !== sessionId) return
      if (!sendingRef.current) return
      api.llmHistory(sessionId).then(({ messages: history }) => {
        setMessages(historyToView(history))
      }).catch(() => {})
    }
    socket.on('llm.response', handler)
    return () => {
      socket.off('llm.response', handler)
    }
  }, [sessionId])

  useEffect(() => {
    sessionStorage.setItem('llm.input', input)
  }, [input])

  useEffect(() => {
    sessionStorage.setItem('llm.fromDate', fromDate)
  }, [fromDate])

  useEffect(() => {
    sessionStorage.setItem('llm.toDate', toDate)
  }, [toDate])

  useEffect(() => {
    sessionStorage.setItem('llm.chatJid', chatJid)
  }, [chatJid])

  useEffect(() => {
    if (!chatJid) {
      setCount(null)
      return
    }
    let cancelled = false
    const range = deriveRange(fromDate, toDate)
    api
      .llmChatCount(chatJid, range)
      .then((r) => {
        if (!cancelled) setCount(r.count)
      })
      .catch(() => {
        if (!cancelled) setCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [chatJid, fromDate, toDate])

  async function send() {
    const text = input.trim()
    if (!text || sending || !chatJid) return
    setSending(true)
    sendingRef.current = true
    setError(null)
    const userMsg = { role: 'user' as const, content: text }
    setMessages((prev) => [...prev, userMsg])
    setInput('')
    const range = deriveRange(fromDate, toDate)
    try {
      const res: LLMChatResponse = await api.llmChat(text, chatJid, sessionId, range)
      const { messages: history } = await api.llmHistory(sessionId)
      const view: LLMMessageView[] = historyToView(history)
      for (let i = view.length - 1; i >= 0; i--) {
        if (view[i].role === 'assistant') {
          view[i].sorted = res.sorted.map((s) => ({
            projectName: s.projectName,
            file: s.file,
            count: s.messageIds.length,
          }))
          break
        }
      }
      setMessages(view)
      if (res.sorted.length) refreshSorted()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setMessages((prev) => [...prev, { role: 'assistant', content: 'Sorry, the LLM request failed.' }])
    } finally {
      sendingRef.current = false
      setSending(false)
    }
  }

  async function clearHistory() {
    const oldId = sessionId
    setMessages([])
    setError(null)
    setInput('')
    setFromDate('')
    setToDate('')
    sessionStorage.removeItem('llm.input')
    sessionStorage.removeItem('llm.fromDate')
    sessionStorage.removeItem('llm.toDate')
    try {
      await api.llmClear(oldId)
    } catch {
      /* ignore */
    }
    const fresh = makeSessionId()
    sessionStorage.setItem('llm.sessionId', fresh)
    setSessionId(fresh)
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

        <span className="text-slate-500">|</span>
        <span className="text-slate-400 shrink-0">From</span>
        <input
          type="date"
          value={fromDate}
          onChange={(e) => setFromDate(e.target.value)}
          className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          title="Only send messages on/after this date to the LLM"
        />
        <span className="text-slate-500">→</span>
        <span className="text-slate-400 shrink-0">To</span>
        <input
          type="date"
          value={toDate}
          onChange={(e) => setToDate(e.target.value)}
          className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          title="Only send messages on/before this date to the LLM"
        />
        {(fromDate || toDate) && (
          <button
            onClick={() => {
              setFromDate('')
              setToDate('')
            }}
            className="px-1.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
            title="Clear date range (use whole history)"
          >
            ✕
          </button>
        )}
        {count !== null && (
          <span
            className={`shrink-0 rounded px-2 py-1 text-[11px] ${
              (fromDate || toDate) ? 'bg-emerald-600/20 text-emerald-300' : 'bg-slate-800 text-slate-400'
            }`}
            title="Messages in the selected date range that the LLM will reference"
          >
            {count} msgs
          </span>
        )}

<div className="ml-auto flex items-center gap-2">
          <button
            onClick={upload}
            disabled={uploading || sorted.length === 0}
            className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/40 text-xs font-medium text-emerald-300 disabled:opacity-40"
            title="Upload all sorted messages to Firebase"
          >
            {uploading ? 'Uploading…' : 'Upload to Firebase'}
          </button>
          <button
            onClick={clearHistory}
            disabled={messages.length === 0}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 disabled:opacity-40"
          >
            Clear
          </button>
        </div>
      </div>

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
                            <span key={s.file || s.projectName} className="text-emerald-300">
                              ✓ {s.projectName || 'Unassigned'}: {s.count} messages{s.file ? ` ({s.file})` : ''}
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
              {uploadResults && (
                <div className="px-3 py-2 border-t border-slate-800 text-[11px] text-emerald-300 flex flex-col gap-1">
                  {uploadResults.map((r) => (
                    <span key={r.projectId}>
                      {r.projectId}: {r.uploaded} uploaded · {r.skipped} skipped
                    </span>
                  ))}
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
    </div>
  )
}
