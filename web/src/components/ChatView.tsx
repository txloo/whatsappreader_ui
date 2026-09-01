import { useCallback, useEffect, useState } from 'react'
import { api } from '../api'
import { socket } from '../socket'
import type { ChatSummary } from '../types'
import { Avatar } from './Avatar'
import { ChatList } from './ChatList'
import { ExportDialog } from './ExportDialog'
import { LLMChat } from './LLMChat'
import { Thread } from './Thread'

export function ChatView({ connected }: { connected: boolean }) {
  const [chats, setChats] = useState<ChatSummary[]>([])
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<ChatSummary | null>(null)
  const [exportOpen, setExportOpen] = useState(false)
  const [tab, setTab] = useState<'chat' | 'llm'>('chat')

  const refresh = useCallback(async () => {
    try {
      const { chats } = await api.chats()
      setChats(chats)
    } catch {
      /* backend not reachable yet */
    }
  }, [])

  useEffect(() => {
    void refresh()
  }, [refresh])

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const updated = () => {
      clearTimeout(timer)
      timer = setTimeout(() => void refresh(), 400)
    }
    const deleted = (payload: { id: string }) => {
      setChats((prev) => prev.filter((c) => c.id !== payload.id))
      setSelectedId((prev) => (prev === payload.id ? null : prev))
    }
    socket.on('chat.updated', updated)
    socket.on('chat.deleted', deleted)
    socket.on('chats.synced', updated)
    return () => {
      socket.off('chat.updated', updated)
      socket.off('chat.deleted', deleted)
      socket.off('chats.synced', updated)
      clearTimeout(timer)
    }
  }, [refresh])

  useEffect(() => {
    if (!selectedId) {
      setSelected(null)
      return
    }
    void api
      .chat(selectedId)
      .then(setSelected)
      .catch(() => setSelected(chats.find((c) => c.id === selectedId) ?? null))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId])

  const filtered = query
    ? chats.filter(
        (c) =>
          c.name.toLowerCase().includes(query.toLowerCase()) ||
          c.id.toLowerCase().includes(query.toLowerCase())
      )
    : chats

  const headerChat = selected ?? chats.find((c) => c.id === selectedId) ?? null

  async function toggleStar(chat: ChatSummary) {
    try {
      await api.starChat(chat.id, !chat.starred, chat.name)
      void refresh()
    } catch {
      /* ignore */
    }
  }

  async function refreshGroupMeta() {
    if (!selectedId) return
    try {
      await api.refreshGroup(selectedId)
      const detail = await api.chat(selectedId)
      setSelected(detail)
      void refresh()
    } catch {
      /* ignore */
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0 bg-slate-950">
      {!connected && (
        <div className="px-4 py-1.5 bg-amber-900/30 border-b border-amber-800 text-[11px] text-amber-300">
          Not connected to WhatsApp — showing saved (exported/starred) chats only.
        </div>
      )}
      <div className="flex-1 flex min-h-0">
        <aside className="w-72 shrink-0 border-r border-slate-700 bg-slate-900 flex flex-col">
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-700">
            <span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Chats</span>
            <button
              onClick={() => setExportOpen(true)}
              className="px-2 py-1 rounded bg-emerald-600/20 hover:bg-emerald-600/40 text-xs font-medium text-emerald-300"
              title="Export selected chats (messages + media) to data/exports/"
            >
              Export
            </button>
          </div>
          <div className="flex items-center gap-1 px-2 py-1.5 border-b border-slate-700">
            <button
              onClick={() => setTab('chat')}
              className={`px-2 py-1 rounded text-xs ${
                tab === 'chat' ? 'bg-emerald-600/30 text-emerald-200' : 'text-slate-400 hover:bg-slate-800'
              }`}
            >
              Chat
            </button>
            <button
              onClick={() => setTab('llm')}
              className={`px-2 py-1 rounded text-xs ${
                tab === 'llm' ? 'bg-emerald-600/30 text-emerald-200' : 'text-slate-400 hover:bg-slate-800'
              }`}
            >
              LLM Chat
            </button>
          </div>
          {tab === 'chat' && (
            <ChatList
              chats={filtered}
              selectedId={selectedId}
              onSelect={setSelectedId}
              query={query}
              onQuery={setQuery}
              onToggleStar={toggleStar}
            />
          )}
          <ExportDialog
            open={exportOpen}
            onClose={() => setExportOpen(false)}
            chats={chats}
            connected={connected}
          />
        </aside>

        <main className="flex-1 flex flex-col min-w-0 min-h-0">
          {tab === 'llm' ? (
            <LLMChat />
          ) : headerChat ? (
            <>
              <div className="flex items-center gap-3 px-4 py-2 bg-slate-900 border-b border-slate-800">
                <Avatar name={headerChat.name} avatarUrl={headerChat.avatarUrl} size={36} />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-slate-100 truncate">
                    {headerChat.name}
                    {headerChat.isGroup && (
                      <span className="ml-2 text-[10px] text-slate-400 font-normal">group</span>
                    )}
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{headerChat.id}</div>
                </div>
                {headerChat.isGroup && connected && (
                  <button
                    onClick={refreshGroupMeta}
                    className="text-xs px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                    title="Fetch group name & metadata"
                  >
                    Refresh name
                  </button>
                )}
              </div>
              <Thread key={selectedId} jid={selectedId} isGroup={headerChat.isGroup} connected={connected} />
            </>
          ) : (
            <div className="flex-1 flex items-center justify-center text-slate-500 text-sm">
              Select a chat to view its messages
            </div>
          )}
        </main>
      </div>
    </div>
  )
}
