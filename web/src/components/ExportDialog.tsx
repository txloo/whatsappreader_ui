import { useEffect, useMemo, useState } from 'react'
import { api } from '../api'
import { socket } from '../socket'
import type { ChatSummary, ExportProgress, ExportStage, ExportSummary, FirebaseProject } from '../types'
import { formatDate } from '../utils'

interface ExportDialogProps {
  open: boolean
  onClose: () => void
  chats: ChatSummary[]
  connected: boolean
}

const STAGE_LABEL: Record<ExportStage, string> = {
  loading: 'reading messages…',
  downloading: 'downloading media…',
  writing: 'writing JSON…',
  uploading: 'uploading to Firebase…',
  done: 'done',
  error: 'failed',
}

export function ExportDialog({ open, onClose, chats, connected }: ExportDialogProps) {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [includeMedia, setIncludeMedia] = useState(true)
  const [exporting, setExporting] = useState(false)
  const [progress, setProgress] = useState<Record<string, ExportProgress>>({})
  const [results, setResults] = useState<ExportSummary[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [projects, setProjects] = useState<FirebaseProject[]>([])
  const [projectId, setProjectId] = useState('')
  const [fromDate, setFromDate] = useState('')
  const [toDate, setToDate] = useState('')

  useEffect(() => {
    if (!open) return
    setQuery('')
    setSelected(new Set())
    setProgress({})
    setResults(null)
    setError(null)
    setProjectId('')
    setFromDate('')
    setToDate('')
    api
      .firebaseProjects()
      .then((res) => setProjects(res.projects))
      .catch(() => setProjects([]))
  }, [open])

  useEffect(() => {
    if (!open) return
    const onProgress = (p: ExportProgress) => setProgress((prev) => ({ ...prev, [p.jid]: p }))
    socket.on('export.progress', onProgress)
    return () => {
      socket.off('export.progress', onProgress)
    }
  }, [open])

  useEffect(() => {
    if (!connected) setIncludeMedia(false)
  }, [connected])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return chats
    return chats.filter((c) => c.name.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
  }, [chats, query])

  const allVisibleSelected = filtered.length > 0 && filtered.every((c) => selected.has(c.id))

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleAll() {
    setSelected((prev) => {
      const next = new Set(prev)
      if (allVisibleSelected) filtered.forEach((c) => next.delete(c.id))
      else filtered.forEach((c) => next.add(c.id))
      return next
    })
  }

  async function startExport() {
    if (selected.size === 0 || exporting) return
    const fromTs = fromDate ? Date.parse(`${fromDate}T00:00:00.000Z`) / 1000 : undefined
    const toTs = toDate ? Date.parse(`${toDate}T23:59:59.999Z`) / 1000 : undefined
    const range = fromTs !== undefined || toTs !== undefined ? { fromTs, toTs } : undefined
    setExporting(true)
    setResults(null)
    setError(null)
    setProgress({})
    try {
      const res = await api.exportChats([...selected], includeMedia, projectId || undefined, range)
      setResults(res.results)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setExporting(false)
    }
  }

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-lg rounded-2xl bg-slate-900 border border-slate-700 shadow-2xl flex flex-col max-h-[85vh]">
        <div className="flex items-center justify-between px-4 py-3 border-b border-slate-700">
          <h2 className="text-sm font-semibold text-slate-100">Export chats</h2>
          <button
            onClick={onClose}
            className="px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
          >
            Close
          </button>
        </div>

        {!results && !exporting && (
          <>
            <div className="p-3 border-b border-slate-800 flex gap-2">
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search chats…"
                className="flex-1 rounded-lg bg-slate-800 px-3 py-1.5 text-sm text-slate-100 placeholder-slate-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
              />
              <button
                onClick={toggleAll}
                className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300 whitespace-nowrap"
              >
                {allVisibleSelected ? 'Clear' : 'Select all'}
              </button>
            </div>
            <div className="flex-1 overflow-y-auto min-h-40">
              {filtered.length === 0 && (
                <div className="p-6 text-center text-sm text-slate-500">No chats match.</div>
              )}
              {filtered.map((chat) => (
                <label
                  key={chat.id}
                  className="flex items-center gap-3 px-4 py-2 hover:bg-slate-800 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selected.has(chat.id)}
                    onChange={() => toggle(chat.id)}
                    className="accent-emerald-500"
                  />
                  <span className="flex-1 min-w-0">
                    <span className="block text-sm text-slate-100 truncate">{chat.name}</span>
                    <span className="block text-[11px] text-slate-500 truncate">
                      {chat.preview || '(no messages)'} · {formatDate(chat.lastMessageTs)}
                    </span>
                  </span>
                </label>
              ))}
            </div>
            <div className="px-4 py-3 border-t border-slate-700 flex flex-col gap-2">
              {!connected && (
                <p className="text-[11px] text-amber-400">
                  Offline — only previously exported data will be exported/uploaded; media requires a
                  linked phone.
                </p>
              )}
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <input
                  type="checkbox"
                  checked={includeMedia}
                  onChange={(e) => setIncludeMedia(e.target.checked)}
                  disabled={!connected}
                  title={connected ? undefined : 'requires a linked phone'}
                  className="accent-emerald-500"
                />
                Include media
              </label>
              <div className="flex items-center gap-2 text-xs text-slate-300">
                <span className="shrink-0">Date range:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="flex-1 rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
                <span className="text-slate-500">→</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="flex-1 rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                />
              </div>
              <p className="text-[11px] text-slate-500 -mt-1">
                Optional — only messages within this window are exported/uploaded. Leave empty for the
                whole history.
              </p>
              {projects.length > 0 && (
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <span className="shrink-0">Upload to Firebase:</span>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="flex-1 rounded-lg bg-slate-800 px-2 py-1 text-xs text-slate-100 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                  >
                    <option value="">Don't upload</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              <div className="flex items-center justify-end gap-2">
                <button
                  onClick={onClose}
                  className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                >
                  Cancel
                </button>
                <button
                  onClick={startExport}
                  disabled={selected.size === 0}
                  className="px-3 py-1.5 rounded bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white"
                >
                  Export {selected.size} chat{selected.size === 1 ? '' : 's'}
                </button>
              </div>
            </div>
          </>
        )}

        {(exporting || results || error) && (
          <div className="flex-1 overflow-y-auto p-4 text-sm space-y-3">
            <p className="text-xs text-slate-400">
              Output folder: <code className="text-slate-300">data/exports/</code> in the project
              directory.
            </p>

            {(fromDate || toDate) && (
              <p className="text-xs text-slate-400">
                Date range:{' '}
                <span className="text-slate-300">
                  {fromDate || '…'} → {toDate || '…'}
                </span>
              </p>
            )}

            {exporting && (
              <div className="space-y-2">
                {[...selected].map((jid) => {
                  const p = progress[jid]
                  const chat = chats.find((c) => c.id === jid)
                  return (
                    <div
                      key={jid}
                      className="flex items-center justify-between gap-3 rounded-lg bg-slate-800 px-3 py-2"
                    >
                      <span className="min-w-0 truncate text-slate-100">{chat?.name ?? jid}</span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {p ? (
                          <>
                            {STAGE_LABEL[p.stage]}
                            {p.stage === 'uploading' && p.current !== undefined && p.total !== undefined && (
                              <span className="ml-2">
                                {p.current}/{p.total}
                              </span>
                            )}
                            {p.downloaded !== undefined && p.failed !== undefined && (
                              <span className="ml-2">
                                {p.downloaded}/{p.downloaded + p.failed} media
                              </span>
                            )}
                          </>
                        ) : (
                          'queued…'
                        )}
                      </span>
                    </div>
                  )
                })}
              </div>
            )}

            {error && (
              <div className="rounded-lg bg-red-900/40 border border-red-700 px-3 py-2 text-xs text-red-300">
                {error}
              </div>
            )}

            {results && (
              <div className="space-y-2">
                {results.map((r) => (
                  <div
                    key={r.chatId}
                    className={`rounded-lg px-3 py-2 border ${
                      r.ok ? 'bg-slate-800 border-slate-700' : 'bg-red-900/40 border-red-700'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-slate-100 truncate">{r.name}</span>
                      <span className="shrink-0 text-xs text-slate-400">
                        {r.messageCount} msgs · {r.media.downloaded}/{r.media.total} media
                      </span>
                    </div>
                    {r.upload && (
                      <div className="mt-1 text-[11px] text-emerald-300">
                        Firebase: {r.upload.uploaded} uploaded · {r.upload.skipped} already uploaded
                      </div>
                    )}
                    <div className="mt-1 text-[11px] text-slate-400 break-all">{r.exportDir}</div>
                    {!r.ok && r.error && (
                      <div className="mt-1 text-[11px] text-red-300">{r.error}</div>
                    )}
                    {r.failures.length > 0 && (
                      <div className="mt-1 text-[11px] text-yellow-400">
                        {r.failures.length} media item{r.failures.length === 1 ? '' : 's'} could not be
                        downloaded (see manifest.json)
                      </div>
                    )}
                  </div>
                ))}
                <button
                  onClick={onClose}
                  className="w-full mt-2 px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-xs text-slate-300"
                >
                  Done
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
