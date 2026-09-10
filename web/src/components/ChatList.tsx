import type { ChatSummary } from '../types'
import { Avatar } from './Avatar'
import { formatDate } from '../utils'

interface ChatListProps {
  chats: ChatSummary[]
  selectedId: string | null
  onSelect: (jid: string) => void
  query: string
  onQuery: (q: string) => void
  onToggleStar: (chat: ChatSummary) => void
}

export function ChatList({ chats, selectedId, onSelect, query, onQuery, onToggleStar }: ChatListProps) {
  return (
    <div className="flex flex-col flex-1 min-h-0">
      <div className="p-2 border-b border-slate-700 shrink-0">
        <input
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder="Search chats…"
          className="w-full rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
        />
      </div>
      <div className="flex-1 overflow-y-auto min-h-0">
        {chats.length === 0 && (
          <div className="p-6 text-center text-sm text-slate-500">
            No chats yet.
            <br />
            <span className="text-xs">History sync may still be running — check the logs.</span>
          </div>
        )}
        {chats.map((chat) => (
          <div
            key={chat.id}
            className={`flex items-center gap-1 pr-1 hover:bg-slate-800 transition-colors ${
              selectedId === chat.id ? 'bg-slate-800 ring-1 ring-inset ring-emerald-600/50' : ''
            }`}
          >
            <button
              onClick={() => onSelect(chat.id)}
              className="flex-1 flex items-center gap-3 px-3 py-2.5 text-left min-w-0"
            >
              <Avatar name={chat.name} avatarUrl={chat.avatarUrl} size={44} />
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-slate-100 text-sm truncate">{chat.name}</span>
                  <span className="text-[10px] text-slate-500 shrink-0">
                    {formatDate(chat.lastMessageTs)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-400 truncate">{chat.preview}</span>
                  {chat.unread > 0 && (
                    <span className="shrink-0 min-w-[18px] h-[18px] rounded-full bg-emerald-500 text-white text-[10px] font-semibold flex items-center justify-center px-1">
                      {chat.unread > 99 ? '99+' : chat.unread}
                    </span>
                  )}
                </div>
              </div>
            </button>
            <button
              onClick={() => onToggleStar(chat)}
              title={chat.starred ? 'Unstar chat' : 'Star chat'}
              className={`shrink-0 w-8 h-8 flex items-center justify-center rounded-lg hover:bg-slate-700 text-sm ${
                chat.starred ? 'text-amber-400' : 'text-slate-600'
              }`}
            >
              {chat.starred ? '★' : '☆'}
            </button>
          </div>
        ))}
      </div>
    </div>
  )
}