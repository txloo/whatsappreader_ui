import { useCallback, useEffect, useState } from 'react'
import { api } from './api'
import { socket } from './socket'
import type { ConnectionStatus, HistoryEvent, StoreStats } from './types'
import { ChatView } from './components/ChatView'
import { Login } from './components/Login'
import { LogsPanel } from './components/LogsPanel'

const STATE_LABEL: Record<string, string> = {
  connecting: 'connecting…',
  qr: 'scan QR to link',
  open: 'connected',
  close: 'disconnected',
}

export function App() {
  const [status, setStatus] = useState<ConnectionStatus>({ state: 'connecting' })
  const [stats, setStats] = useState<StoreStats>({ chats: 0, messages: 0, contacts: 0 })
  const [history, setHistory] = useState<HistoryEvent | null>(null)
  const [logsOpen, setLogsOpen] = useState(true)
  const [hasSaved, setHasSaved] = useState(false)
  const [wantsLogin, setWantsLogin] = useState(false)

  useEffect(() => {
    let resolved = 0
    let state: ConnectionStatus['state'] | undefined
    let chats = 0
    const maybeAutoOffline = () => {
      resolved++
      if (resolved === 2 && chats > 0 && state && state !== 'open') {
        void api.setOffline(true).catch(() => {})
      }
    }
    void api
      .status()
      .then((res) => {
        state = res.status.state
        setStatus(res.status)
        setStats(res.stats)
        maybeAutoOffline()
      })
      .catch(() => {})
    void api
      .chats()
      .then(({ chats: list }) => {
        chats = list.length
        setHasSaved(chats > 0)
        maybeAutoOffline()
      })
      .catch(() => {})
  }, [])

  useEffect(() => {
    const onStatus = (s: ConnectionStatus) => {
      setStatus(s)
      if (s.state === 'open') setWantsLogin(false)
    }
    const onHistory = (h: HistoryEvent) => {
      setHistory(h)
      void api
        .status()
        .then((res) => setStats(res.stats))
        .catch(() => {})
    }
    socket.on('status', onStatus)
    socket.on('history', onHistory)
    return () => {
      socket.off('status', onStatus)
      socket.off('history', onHistory)
    }
  }, [])

  const connected = status.state === 'open'
  const offline = !!status.offline
  const showViewer = offline || ((connected || hasSaved) && !wantsLogin && !status.loggedOut)

  const dot =
    status.state === 'open'
      ? 'bg-emerald-400'
      : status.state === 'close'
        ? 'bg-red-500'
        : 'bg-amber-400 animate-pulse'

  const syncing = history && !history.isLatest

  const logout = useCallback(() => {
    setWantsLogin(true)
    void api.logout().catch(() => {})
  }, [])

  const startLogin = useCallback(() => {
    setWantsLogin(true)
    void api.login().catch(() => setWantsLogin(false))
  }, [])

  const viewOffline = useCallback(() => {
    setWantsLogin(false)
    void api.setOffline(true).catch(() => {})
  }, [])

  return (
    <div className="h-full flex flex-col overflow-hidden bg-slate-950 text-slate-100">
      <header className="flex items-center gap-3 px-4 py-2 bg-slate-900 border-b border-slate-800 shrink-0">
        <div className="flex items-center gap-2">
          <span className={`h-2.5 w-2.5 rounded-full ${dot}`} />
          <span className="text-sm font-semibold">{STATE_LABEL[status.state]}</span>
        </div>

        {syncing && (
          <div className="flex items-center gap-2 flex-1 min-w-0 max-w-sm">
            <div className="flex-1 h-1.5 rounded-full bg-slate-800 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${Math.min(100, Math.max(0, history.progress))}%` }}
              />
            </div>
            <span className="text-[11px] text-slate-400 whitespace-nowrap">
              history sync {history.progress}%
            </span>
          </div>
        )}

        <div className="ml-auto flex items-center gap-3 text-[11px] text-slate-400">
          <span title="stored chats">💬 {stats.chats}</span>
          <span title="stored messages">✉️ {stats.messages}</span>
          {!connected && (
            <button
              onClick={startLogin}
              className="px-2 py-0.5 rounded bg-emerald-700/40 hover:bg-emerald-700/60 text-emerald-200"
            >
              Link device
            </button>
          )}
          {connected && (
            <button
              onClick={logout}
              className="px-2 py-0.5 rounded bg-slate-800 hover:bg-red-900/60 text-red-300"
            >
              Log out
            </button>
          )}
        </div>
      </header>

      {showViewer ? <ChatView connected={connected} /> : <Login status={status} onViewOffline={viewOffline} />}

      <LogsPanel open={logsOpen} onToggle={() => setLogsOpen((v) => !v)} />
    </div>
  )
}
