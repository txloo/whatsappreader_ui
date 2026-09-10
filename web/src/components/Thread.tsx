import { useCallback, useEffect, useRef, useState } from 'react'
import { api } from '../api'
import { socket } from '../socket'
import type { NormalizedMessage, TranslationMap, TranslateProgress } from '../types'
import { formatDate } from '../utils'
import { MessageBubble } from './MessageBubble'

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'zh', label: 'Chinese' },
  { code: 'es', label: 'Spanish' },
  { code: 'fr', label: 'French' },
  { code: 'de', label: 'German' },
  { code: 'ja', label: 'Japanese' },
  { code: 'ko', label: 'Korean' },
  { code: 'ar', label: 'Arabic' },
  { code: 'pt', label: 'Portuguese' },
  { code: 'ru', label: 'Russian' },
  { code: 'hi', label: 'Hindi' },
  { code: 'ms', label: 'Malay' },
]

interface ThreadProps {
  jid: string | null
  isGroup: boolean
  connected: boolean
}

function dateKey(ts: number): string {
  if (!ts) return 'unknown'
  return new Date(ts * 1000).toDateString()
}

export function Thread({ jid, isGroup, connected }: ThreadProps) {
  const [messages, setMessages] = useState<NormalizedMessage[]>([])
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(false)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [requestingOlder, setRequestingOlder] = useState(false)
  const [autoScroll, setAutoScroll] = useState(true)
  const [targetLang, setTargetLang] = useState('en')
  const [translations, setTranslations] = useState<TranslationMap>({})
  const [translating, setTranslating] = useState(false)
  const [translateProgress, setTranslateProgress] = useState<TranslateProgress | null>(null)

  const scrollRef = useRef<HTMLDivElement>(null)
  const nearBottomRef = useRef(true)
  const messagesRef = useRef<NormalizedMessage[]>([])
  messagesRef.current = messages
  const messageCountRef = useRef(0)
  messageCountRef.current = messages.length

  const scrollToBottom = useCallback((behavior: ScrollBehavior = 'auto') => {
    const el = scrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [])

  const mergeNewest = useCallback((incoming: NormalizedMessage[]) => {
    setMessages((prev) => {
      const existing = new Set(prev.map((m) => m.id))
      const added = incoming.filter((m) => !existing.has(m.id))
      if (added.length === 0) return prev
      const merged = [...prev, ...added].sort((a, b) => a.ts - b.ts || (a.id < b.id ? -1 : 1))
      return merged
    })
  }, [])

  useEffect(() => {
    if (!jid) return
    let cancelled = false
    setLoading(true)
    setMessages([])
    setHasMore(false)
    void api
      .messages(jid, 50)
      .then((res) => {
        if (cancelled) return
        setMessages([...res.messages].reverse())
        setHasMore(res.hasMore)
        nearBottomRef.current = true
        requestAnimationFrame(() => scrollToBottom())
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [jid, scrollToBottom])

  useEffect(() => {
    if (!jid) return
    setTranslations({})
    void api.getTranslations(jid, targetLang).then((res) => setTranslations(res.translations)).catch(() => {})
  }, [jid, targetLang])

  useEffect(() => {
    if (!jid) return
    const handler = (payload: { jid: string; msg: NormalizedMessage }) => {
      if (payload.jid !== jid) return
      mergeNewest([payload.msg])
      if (autoScroll && nearBottomRef.current) requestAnimationFrame(() => scrollToBottom('smooth'))
    }
    socket.on('message.new', handler)
    return () => {
      socket.off('message.new', handler)
    }
  }, [jid, mergeNewest, scrollToBottom, autoScroll])

  useEffect(() => {
    const onProgress = (p: TranslateProgress) => setTranslateProgress(p)
    socket.on('translate.progress', onProgress)
    return () => {
      socket.off('translate.progress', onProgress)
    }
  }, [])

  useEffect(() => {
    if (!jid) return
    const handler = (payload: { jid: string }) => {
      if (payload.jid !== jid) return
      void api
        .messages(jid, Math.max(messageCountRef.current, 50))
        .then((res) => {
          setMessages([...res.messages].reverse())
          setHasMore(res.hasMore)
        })
        .catch(() => {})
    }
    socket.on('media.updated', handler)
    return () => {
      socket.off('media.updated', handler)
    }
  }, [jid])

  async function loadOlder() {
    if (!jid || messages.length === 0 || loadingOlder) return
    const beforeTs = messages[0].ts
    setLoadingOlder(true)
    try {
      const res = await api.messages(jid, 50, beforeTs)
      setMessages((prev) => {
        const existing = new Set(prev.map((m) => m.id))
        const older = res.messages
          .filter((m) => !existing.has(m.id))
          .reverse()
        if (older.length === 0) return prev
        return [...older, ...prev]
      })
      setHasMore(res.hasMore)
    } finally {
      setLoadingOlder(false)
    }
  }

  async function requestOlderFromPhone() {
    if (!jid || requestingOlder) return
    setRequestingOlder(true)
    try {
      await api.loadOlder(jid)
      setTimeout(() => {
        void api
          .messages(jid, 50)
          .then((res) => mergeNewest(res.messages))
          .catch(() => {})
          .finally(() => setRequestingOlder(false))
      }, 4000)
    } catch {
      setRequestingOlder(false)
    }
  }

  async function translateAll() {
    if (!jid || translating) return
    const allTranslated = messages.length > 0 && messages.every((m) => !m.text || translations[m.id])
    if (allTranslated) return
    setTranslating(true)
    setTranslateProgress(null)
    try {
      const res = await api.translateChat(jid, targetLang)
      setTranslations(res.translations)
    } catch {
      /* error shown via progress */
    } finally {
      setTranslating(false)
      setTranslateProgress(null)
    }
  }

  const translateSingle = useCallback(
    async (msg: NormalizedMessage) => {
      if (!jid || !msg.text) return
      try {
        const res = await api.translateMessages(jid, [msg.id], [msg.text], targetLang)
        setTranslations((prev) => ({ ...prev, ...res.translations }))
      } catch {
        /* ignore */
      }
    },
    [jid, targetLang]
  )

  function onScroll() {
    const el = scrollRef.current
    if (!el) return
    nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120
  }

  if (!jid) {
    return (
      <div className="flex-1 flex items-center justify-center bg-slate-950 text-slate-500 text-sm">
        Select a chat to view its messages
      </div>
    )
  }

  return (
    <div className="flex-1 flex flex-col bg-slate-950 min-w-0 min-h-0">
      <div className="flex items-center justify-between px-4 py-1.5 bg-slate-900/60 border-b border-slate-800 text-xs">
        <div className="flex items-center gap-3 text-slate-400">
          <span className="inline-block h-1.5 w-1.5 rounded-full bg-emerald-400" />
          <span>{messages.length} messages</span>
          <label className="flex items-center gap-1 text-slate-400">
            <input
              type="checkbox"
              checked={autoScroll}
              onChange={(e) => setAutoScroll(e.target.checked)}
            />
            autoscroll
          </label>
        </div>
        <div className="flex items-center gap-2">
          <select
            value={targetLang}
            onChange={(e) => setTargetLang(e.target.value)}
            className="rounded bg-slate-800 px-2 py-1 text-xs text-slate-300 focus:outline-none focus:ring-1 focus:ring-emerald-500"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
          <button
            onClick={translateAll}
            disabled={translating || messages.length === 0}
            className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-50"
            title="Translate all messages in this chat"
          >
            {translating
              ? translateProgress
                ? `Translating ${translateProgress.done}/${translateProgress.total}…`
                : 'Translating…'
              : (() => {
                  const textMsgs = messages.filter((m) => m.text)
                  const untranslated = textMsgs.filter((m) => !translations[m.id])
                  return untranslated.length === 0
                    ? 'All translated'
                    : `Translate all (${untranslated.length}/${textMsgs.length})`
                })()}
          </button>
          {connected && (
            <button
              onClick={requestOlderFromPhone}
              disabled={requestingOlder}
              className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-50"
            >
              {requestingOlder ? 'Requesting…' : 'Fetch older from phone'}
            </button>
          )}
        </div>
      </div>

      <div ref={scrollRef} onScroll={onScroll} className="flex-1 overflow-y-auto py-3">
        {loading && (
          <div className="text-center py-8 text-sm text-slate-500">Loading messages…</div>
        )}

        {!loading && messages.length === 0 && (
          <div className="text-center py-16 text-sm text-slate-500">
            No messages here yet.
            <br />
            <span className="text-xs">History sync may still be running — check the logs.</span>
          </div>
        )}

        {!loading && hasMore && (
          <div className="flex justify-center py-2">
            <button
              onClick={loadOlder}
              disabled={loadingOlder}
              className="px-3 py-1.5 rounded-full bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 disabled:opacity-50"
            >
              {loadingOlder ? 'Loading…' : 'Load older'}
            </button>
          </div>
        )}

        {messages.map((m, i) => {
          const showDate = i === 0 || dateKey(m.ts) !== dateKey(messages[i - 1].ts)
          return (
            <div key={m.id}>
              {showDate && (
                <div className="flex justify-center my-2">
                  <span className="px-3 py-0.5 rounded-full bg-slate-800/80 text-slate-400 text-[10px]">
                    {formatDate(m.ts)}
                  </span>
                </div>
              )}
              <MessageBubble
                msg={m}
                isGroup={isGroup}
                jid={jid}
                translatedText={translations[m.id]}
                onTranslate={translateSingle}
              />
            </div>
          )
        })}
      </div>
    </div>
  )
}
