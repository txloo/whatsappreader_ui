import { useEffect, useState } from 'react'
import QRCode from 'qrcode'
import type { ConnectionStatus } from '../types'

interface LoginProps {
  status: ConnectionStatus
  onViewOffline: () => void
}

export function Login({ status, onViewOffline }: LoginProps) {
  const [qrUrl, setQrUrl] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    if (status.qr) {
      QRCode.toDataURL(status.qr, {
        width: 280,
        margin: 1,
        errorCorrectionLevel: 'M',
        color: { dark: '#0f172a', light: '#ffffff' },
      })
        .then((url) => {
          if (!cancelled) setQrUrl(url)
        })
        .catch(() => setQrUrl(null))
    } else {
      setQrUrl(null)
    }
    return () => {
      cancelled = true
    }
  }, [status.qr])

  return (
    <div className="flex-1 flex items-center justify-center bg-slate-950 p-6 overflow-y-auto">
      <div className="max-w-md w-full text-center">
        <h1 className="text-2xl font-bold text-slate-100">WhatsApp Reader</h1>
        <p className="mt-1 text-sm text-slate-400">
          Link your WhatsApp account to browse your chat history locally.
        </p>

        <div className="mt-8 rounded-2xl bg-slate-900 border border-slate-800 p-6">
          {status.state === 'qr' && qrUrl && (
            <>
              <img
                src={qrUrl}
                alt="WhatsApp QR code"
                className="mx-auto rounded-lg bg-white p-2 w-64 h-64"
              />
              <p className="mt-4 text-sm text-slate-300">
                Scan this code with your phone:
                <br />
                <span className="text-slate-400">
                  WhatsApp → Settings → Linked devices → Link a device
                </span>
              </p>
            </>
          )}

          {status.state === 'qr' && !qrUrl && (
            <div className="text-sm text-slate-400">Rendering QR code…</div>
          )}

          {status.state === 'connecting' && (
            <div className="py-8">
              <div className="mx-auto h-8 w-8 animate-spin rounded-full border-2 border-slate-600 border-t-emerald-400" />
              <p className="mt-4 text-sm text-slate-300">Connecting to WhatsApp…</p>
            </div>
          )}

          {status.state === 'close' && !status.loggedOut && (
            <div className="py-6">
              <div className="text-red-400 text-3xl">⚠</div>
              <p className="mt-2 text-sm text-red-300">Connection closed</p>
              <p className="mt-1 text-xs text-slate-400 break-all">{status.lastDisconnect}</p>
              <p className="mt-3 text-xs text-slate-500">Reconnecting automatically…</p>
            </div>
          )}

          {status.state === 'close' && status.loggedOut && (
            <div className="py-6">
              <div className="text-slate-400 text-3xl">👋</div>
              <p className="mt-2 text-sm text-slate-200">You've been logged out.</p>
              <p className="mt-1 text-xs text-slate-400 break-all">{status.lastDisconnect}</p>
              <p className="mt-3 text-xs text-slate-500">
                Starting a fresh session — a new QR code will appear to link your phone again.
              </p>
            </div>
          )}

          {status.state === 'open' && (
            <div className="py-8 text-sm text-emerald-400">
              Connected as {status.me?.id ?? 'yourself'} — loading your chats…
            </div>
          )}

          <div className="mt-5">
            <button
              onClick={onViewOffline}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-sm text-slate-300"
              title="Browse exported and starred chats without a WhatsApp connection"
            >
              View offline mode
            </button>
            <p className="mt-2 text-[11px] text-slate-500">
              Browse exported/starred chats without linking — no QR needed.
            </p>
          </div>
        </div>

        <div className="mt-6 text-xs text-slate-500 leading-relaxed">
          <p>
            This is an unofficial client (Baileys). Use with your own account.
            <br />
            All data stays on this machine in the <code>data/</code> folder.
          </p>
        </div>
      </div>
    </div>
  )
}
