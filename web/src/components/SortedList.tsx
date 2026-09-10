import type { FirebaseProject, SortedMessages } from '../types'

interface SortedListProps {
  sorted: SortedMessages[]
  projects: FirebaseProject[]
  selectedSortedKey: string | null
  onSelectSorted: (item: SortedMessages) => void
  onDeleteSorted: (projectId: string, chatJid: string) => void
  conversationActive: boolean
  onSelectConversation: () => void
}

function sortedKey(item: SortedMessages): string {
  return `${item.projectId}::${item.chatJid}::${item.file}`
}

export function SortedList({
  sorted,
  projects,
  selectedSortedKey,
  onSelectSorted,
  onDeleteSorted,
  conversationActive,
  onSelectConversation,
}: SortedListProps) {
  const nameOf = (item: SortedMessages) => {
    const project = projects.find((p) => p.id === item.projectId)
    return project?.name ?? (item.projectId || 'Unassigned')
  }
  return (
    <div className="flex-1 overflow-y-auto min-h-0">
      <div
        className={`flex items-center gap-1 pr-1 hover:bg-slate-800 transition-colors ${
          conversationActive ? 'bg-slate-800 ring-1 ring-inset ring-emerald-600/50' : ''
        }`}
      >
        <button
          onClick={onSelectConversation}
          className="flex-1 flex items-center gap-3 px-3 py-2.5 text-left min-w-0"
        >
          <div className="w-11 h-11 rounded-full bg-slate-700 text-slate-200 flex items-center justify-center text-lg shrink-0">
            💬
          </div>
          <div className="flex-1 min-w-0">
            <div className="font-medium text-slate-100 text-sm truncate">Conversation</div>
            <div className="text-xs text-slate-400 truncate">LLM chat assistant</div>
          </div>
        </button>
      </div>

      {sorted.length === 0 && (
        <div className="p-6 text-center text-sm text-slate-500">
          No sorted chats yet.
          <br />
          <span className="text-xs">Use the conversation above to sort messages by project.</span>
        </div>
      )}
      {sorted.map((item) => {
        const key = sortedKey(item)
        const selected = selectedSortedKey === key
        return (
          <div
            key={key}
            className={`flex items-center gap-1 pr-1 hover:bg-slate-800 transition-colors ${
              selected ? 'bg-slate-800 ring-1 ring-inset ring-emerald-600/50' : ''
            }`}
          >
            <button
              onClick={() => onSelectSorted(item)}
              className="flex-1 flex items-center gap-3 px-3 py-2.5 text-left min-w-0"
            >
              <div className="w-11 h-11 rounded-full bg-emerald-900/60 text-emerald-300 flex items-center justify-center text-xs font-semibold shrink-0 capitalize">
                {nameOf(item).slice(0, 2)}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-slate-100 text-sm truncate">
                    {nameOf(item)}
                  </span>
                  <span className="text-[10px] text-slate-500 shrink-0">{item.messages.length}</span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs text-slate-400 truncate">
                    {item.projectId ? `${item.projectId} · ` : ''}{item.chatJid}
                  </span>
                </div>
              </div>
            </button>
            <button
              onClick={() => onDeleteSorted(item.projectId, item.chatJid)}
              title="Delete sorted file"
              className="shrink-0 w-8 h-8 flex items-center justify-center rounded-lg hover:bg-red-900/60 text-slate-500 hover:text-red-300 text-sm"
            >
              🗑
            </button>
          </div>
        )
      })}
    </div>
  )
}