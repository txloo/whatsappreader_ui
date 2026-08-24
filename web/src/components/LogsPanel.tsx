import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { api } from '../api'
import { socket } from '../socket'
import type { LogEntry } from '../types'

const LEVEL_COLORS: Record<string, string> = {
  trace: 'text-slate-500',
  debug: 'text-cyan-500',
  info: 'text-green-500',
  warn: 'text-yellow-500',
  error: 'text-red-500',
  fatal: 'text-red-400',
}

interface LogsPanelProps {
  open: boolean
  onToggle: () => void
}

export function LogsPanel({ open, onToggle }: LogsPanelProps) {
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [tagFilter, setTagFilter] = useState('all')
  const [levelFilter, setLevelFilter] = useState('all')
  const [autoScroll, setAutoScroll] = useState(true)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    void api.logs().then(({ logs }) => setLogs(logs)).catch(() => {})
  }, [open])

  useEffect(() => {
    const handler = (entry: LogEntry) => {
      setLogs((prev) => [...prev.slice(-500), entry])
    }
    socket.on('log', handler)
    return () => {
      socket.off('log', handler)
    }
  }, [])

  useEffect(() => {
    if (autoScroll && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight
    }
  }, [logs, autoScroll])

  const tags = useMemo(() => Array.from(new Set(logs.map((l) => l.tag))).sort(), [logs])

  const visible = useMemo(() => {
    return logs.filter(
      (l) =>
        (tagFilter === 'all' || l.tag === tagFilter) &&
        (levelFilter === 'all' || l.level === levelFilter)
    )
  }, [logs, tagFilter, levelFilter])

  const copy = useCallback(() => {
    const text = visible
      .map((l) => `${l.time} [${l.level}] [${l.tag}] ${l.msg}${l.data ? ' ' + l.data : ''}`)
      .join('\n')
    void navigator.clipboard.writeText(text)
  }, [visible])

  return (
    <div className="flex flex-col border-t border-slate-700 bg-slate-900">
      <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-800">
        <button
          onClick={onToggle}
          className="px-2 py-0.5 text-xs rounded bg-slate-700 hover:bg-slate-600 text-slate-200"
        >
          {open ? 'Hide logs' : 'Show logs'}
        </button>
        <span className="text-xs font-semibold text-slate-300 tracking-wide uppercase">Logs</span>
        <select
          value={tagFilter}
          onChange={(e) => setTagFilter(e.target.value)}
          className="ml-auto text-xs bg-slate-700 text-slate-200 rounded px-1.5 py-0.5"
        >
          <option value="all">all tags</option>
          {tags.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <select
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value)}
          className="text-xs bg-slate-700 text-slate-200 rounded px-1.5 py-0.5"
        >
          <option value="all">all levels</option>
          <option value="trace">trace</option>
          <option value="debug">debug</option>
          <option value="info">info</option>
          <option value="warn">warn</option>
          <option value="error">error</option>
        </select>
        <label className="flex items-center gap-1 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={autoScroll}
            onChange={(e) => setAutoScroll(e.target.checked)}
          />
          autoscroll
        </label>
        <button
          onClick={copy}
          className="px-2 py-0.5 text-xs rounded bg-slate-700 hover:bg-slate-600 text-slate-200"
        >
          Copy
        </button>
      </div>
      {open && (
        <div
          ref={bodyRef}
          className="h-56 overflow-y-auto px-3 py-2 font-mono text-[11px] leading-4"
        >
          {visible.map((l, i) => (
            <div key={i} className="whitespace-pre-wrap break-all">
              <span className="text-slate-500">{l.time.slice(11, 19)}</span>{' '}
              <span className={LEVEL_COLORS[l.level] ?? 'text-slate-300'}>
                [{l.level.toUpperCase()}]
              </span>{' '}
              <span className="text-violet-400">[{l.tag}]</span>{' '}
              <span className="text-slate-200">{l.msg}</span>
              {l.data ? <span className="text-slate-400"> {l.data}</span> : null}
            </div>
          ))}
          {visible.length === 0 && (
            <div className="text-slate-500 italic">No log entries yet…</div>
          )}
        </div>
      )}
    </div>
  )
}
