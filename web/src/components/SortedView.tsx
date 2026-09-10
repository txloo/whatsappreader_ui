import type { SortedMessages } from '../types'
import { formatDate, formatTime, shortNumber } from '../utils'

function dateKey(ts: number): string {
  if (!ts) return 'unknown'
  return new Date(ts * 1000).toDateString()
}

export function SortedView({ projects }: { projects: SortedMessages[] }) {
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
        <div key={`${project.projectId}-${project.chatJid}-${project.file}`} className="mb-6">
          <div className="flex items-center justify-between px-1 mb-2">
            <div className="flex items-center gap-2">
              <span className="text-xs font-semibold text-emerald-300 uppercase tracking-wide">
                {project.projectName || project.projectId || 'Unassigned'}
              </span>
              {project.projectId && (
                <span className="text-[10px] text-slate-500">{project.projectId}</span>
              )}
            </div>
            <span className="text-[10px] text-slate-500">{project.messages.length} messages</span>
          </div>
          <div className="px-1 mb-2 -mt-1">
            <span
              className="inline-block max-w-full truncate text-[10px] font-mono text-slate-500"
              title={project.file}
            >
              {project.file}
            </span>
          </div>
          <div className="rounded-xl border border-slate-800 overflow-hidden">
            {project.messages.map((m, i) => {
              const prevMsg = project.messages.slice(0, i).filter((p) => p !== null).pop()
              const showDate = m !== null && (i === 0 || dateKey(m.ts) !== dateKey(prevMsg?.ts ?? 0))
              if (!m) {
                return (
                  <div
                    key={project.messageIds[i] ?? `unresolved-${i}`}
                    className="px-3 py-1.5 text-[11px] text-slate-600 border-t border-slate-800/60"
                  >
                    <span className="font-mono">{project.messageIds[i]}</span>
                    <span className="text-slate-700 ml-1">— not found in store</span>
                  </div>
                )
              }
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