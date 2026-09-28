import path from 'node:path'
import { rm } from 'node:fs/promises'
import {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  makeWASocket,
  useMultiFileAuthState,
  type WASocket,
} from '@whiskeysockets/baileys'
import { Boom } from '@hapi/boom'
import type { Server as IOServer } from 'socket.io'
import { MemoryStore } from './memoryStore.js'
import { StarredStore } from './starred.js'
import { exportChat } from './exporter.js'
import { log, pinoLogger } from './logger.js'
import { normalizeMessage } from './normalize.js'
import { toNumber } from './util.js'

export interface ConnectionStatus {
  state: 'connecting' | 'qr' | 'open' | 'close'
  qr?: string
  isOnline?: boolean
  isNewLogin?: boolean
  lastDisconnect?: string
  loggedOut?: boolean
  offline?: boolean
  me?: { id: string; name?: string }
}

const MAX_RETRY_DELAY = 30_000

export interface BaileysService {
  start: () => Promise<void>
  stop: () => Promise<void>
  logout: () => Promise<void>
  setOffline: (on: boolean) => void
  getSock: () => WASocket | null
  getStatus: () => ConnectionStatus
  isConnected: () => boolean
  loadOlder: (jid: string) => Promise<{ requested: boolean; reason: string }>
  refreshGroup: (jid: string) => Promise<{ subject: string | undefined }>
}

export function createBaileys(
  store: MemoryStore,
  io: IOServer,
  dataDir: string,
  starred: StarredStore,
  exportsDir: string
): BaileysService {
  const authDir = path.join(dataDir, 'auth')
  let socket: WASocket | null = null
  let starting = false
  let stopped = false
  let offline = false
  let retryCount = 0
  let reconnectTimer: NodeJS.Timeout | null = null

  const status: ConnectionStatus = { state: 'connecting' }
  let connected = false
  let historySynced = false
  const pendingExports = new Map<string, NodeJS.Timeout>()
  const EXPORT_DEBOUNCE_MS = 5_000
  const CATCHUP_DELAY_MS = 20_000

  function scheduleStarredCatchUp(): void {
    setTimeout(() => {
      if (!connected || !socket || stopped || offline) return
      const starredChats = starred.list()
      if (starredChats.length === 0) return
      log.info('auto-export', `connection open — catch-up export for ${starredChats.length} starred chats`)
      for (const s of starredChats) exportStarredChat(s.jid)
    }, CATCHUP_DELAY_MS)
  }

  function exportStarredChat(jid: string): void {
    const existing = pendingExports.get(jid)
    if (existing) clearTimeout(existing)
      pendingExports.set(
      jid,
      setTimeout(() => {
        pendingExports.delete(jid)
        if (!connected || !socket) return
        if (!starred.isStarred(jid)) return
        void (async () => {
          try {
            log.info('auto-export', `exporting starred chat ${jid}`)
            const summary = await exportChat(store, socket, exportsDir, jid, {
              jids: [jid],
              includeMedia: true,
              offline: false,
              fromLatestExported: true,
            })
            if (!summary.ok) {
              log.warn('auto-export', `auto-export failed for ${jid}: ${summary.error}`)
              return
            }
            io.emit('media.updated', { jid })
            log.info(
              'auto-export',
              `auto-export done for ${jid}: ${summary.messageCount} messages, media ${summary.media.downloaded}/${summary.media.total} downloaded, ${summary.media.failed} failed`
            )
            if (summary.failures.length > 0) {
              log.warn('auto-export', `${summary.failures.length} media item(s) failed for ${jid} (see manifest.json)`)
              for (const f of summary.failures.slice(0, 10)) {
                log.warn('auto-export', `media failure in ${jid}: ${f.msgId} (${f.type}): ${f.reason}`)
              }
              if (summary.failures.length > 10) {
                log.warn('auto-export', `... and ${summary.failures.length - 10} more for ${jid} (see manifest.json)`)
              }
            }
          } catch (error) {
            log.warn('auto-export', `auto-export failed for ${jid}: ${error instanceof Error ? error.message : String(error)}`)
          }
        })()
      }, EXPORT_DEBOUNCE_MS)
    )
  }

  function emitStatus(): void {
    io.emit('status', { ...status })
  }

  function scheduleReconnect(): void {
    if (stopped) return
    const delay = Math.min(1000 * 2 ** retryCount, MAX_RETRY_DELAY)
    retryCount += 1
    log.warn('socket', `scheduling reconnect in ${Math.round(delay / 1000)}s (attempt ${retryCount})`)
    reconnectTimer = setTimeout(() => {
      void start()
    }, delay)
  }

  async function start(): Promise<void> {
    if (starting || stopped || offline) return
    starting = true
    if (reconnectTimer) {
      clearTimeout(reconnectTimer)
      reconnectTimer = null
    }

    try {
      log.info('auth', 'loading session state from auth directory')
      const { state, saveCreds } = await useMultiFileAuthState(authDir)

      if (state.creds.me?.id) {
        log.info('auth', `existing session found — logged in as ${state.creds.me.id}`)
      } else {
        log.info('auth', 'no saved session — a QR code will be generated for pairing')
      }

      const { version } = await fetchLatestBaileysVersion()
      log.info('socket', `using WhatsApp Web version ${version.join('.')}`)

      const sock = makeWASocket({
        version,
        logger: pinoLogger,
        browser: Browsers.macOS('Chrome'),
        syncFullHistory: true,
        markOnlineOnConnect: false,
        auth: {
          creds: state.creds,
          keys: makeCacheableSignalKeyStore(state.keys, pinoLogger),
        },
        getMessage: async (key) => {
          if (!key.remoteJid || !key.id) return undefined
          return store.getMessage(key.remoteJid, key.id)?.message ?? undefined
        },
      })
      socket = sock

      wireEvents(sock, saveCreds)
      starting = false
    } catch (error) {
      starting = false
      log.error('socket', `failed to create socket: ${error instanceof Error ? error.message : String(error)}`)
      scheduleReconnect()
    }
  }

  function wireEvents(
    sock: WASocket,
    saveCreds: () => Promise<void>
  ): void {
    sock.ev.on('connection.update', (update) => {
      const { connection, lastDisconnect, qr, isNewLogin, isOnline, receivedPendingNotifications } = update

      if (qr) {
        log.info('socket', 'QR code generated — open the UI and scan it with your phone')
        status.state = 'qr'
        status.qr = qr
        emitStatus()
      }
      if (connection === 'connecting') {
        log.info('socket', 'connecting — WebSocket handshake started')
        status.state = 'connecting'
        status.qr = undefined
        emitStatus()
      }
      if (connection === 'open') {
        retryCount = 0
        connected = true
        const me = sock.authState.creds.me
        log.info('socket', `connection open (isNewLogin=${isNewLogin}, isOnline=${isOnline})`)
        status.state = 'open'
        status.isOnline = isOnline
        status.isNewLogin = isNewLogin
        status.lastDisconnect = undefined
        status.loggedOut = false
        status.me = { id: me?.id ?? '', name: me?.name ?? '' }
        emitStatus()
        log.info('socket', 'initial queries running (props, blocklist, privacy)')
        scheduleStarredCatchUp()
      }
      if (receivedPendingNotifications) {
        historySynced = true
        log.info('socket', 'receivedPendingNotifications — fully caught up with offline messages')
      }
      if (connection === 'close') {
        connected = false
        const boomError = lastDisconnect?.error instanceof Boom ? lastDisconnect.error : undefined
        const code = boomError?.output?.statusCode
        const reason = boomError?.message ?? lastDisconnect?.error?.message ?? `code ${code}`
        const loggedOut = code === DisconnectReason.loggedOut
        status.state = 'close'
        status.lastDisconnect = reason
        status.loggedOut = loggedOut
        emitStatus()
        if (loggedOut) {
          log.error('socket', `connection closed — LOGGED OUT (${reason}). Session cleared, restarting to generate a fresh QR`)
          socket = null
          retryCount = 0
          status.me = undefined
          status.qr = undefined
          emitStatus()
          void (async () => {
            await rm(authDir, { recursive: true, force: true })
            log.info('auth', 'auth directory removed — fresh session on reconnect')
            if (!offline) scheduleReconnect()
          })()
        } else {
          log.warn('socket', `connection closed (${reason})`)
          if (!offline) scheduleReconnect()
        }
      }
    })

    sock.ev.on('creds.update', async () => {
      await saveCreds()
      log.debug('auth', 'credentials updated & saved to disk')
    })

    sock.ev.on('messaging-history.set', ({ chats, contacts, messages, isLatest, progress, syncType }) => {
      const stored = store.upsertMessages(messages)
      store.upsertChats(chats)
      store.upsertContacts(contacts)
      log.info(
        'history',
        `sync chunk: +${chats.length} chats, +${messages.length} messages (${stored} stored), +${contacts.length} contacts, ` +
          `progress=${progress}%, latest=${isLatest}, type=${syncType}`
      )
      io.emit('history', {
        chats: chats.length,
        contacts: contacts.length,
        messages: messages.length,
        progress: toNumber(progress),
        isLatest,
        syncType,
      })
      if (isLatest) {
        historySynced = true
        log.info('history', 'full history sync complete — notifying UI to refresh chats')
        io.emit('chats.synced', {})
        for (const s of starred.list()) {
          exportStarredChat(s.jid)
        }
      }
    })

    sock.ev.on('messaging-history.status', (update) => {
      log.info('history', `sync status: type=${update.syncType}, status=${update.status}`)
    })

    sock.ev.on('messages.upsert', ({ messages, type }) => {
      store.upsertMessages(messages)
      if (type === 'notify') {
        log.info('messages', `upsert type=notify count=${messages.length} (live)`)
        if (historySynced) {
          const seen = new Set<string>()
          for (const msg of messages) {
            const jid = store.canonicalJid(msg.key?.remoteJid)
            if (jid && !seen.has(jid) && starred.isStarred(jid)) {
              seen.add(jid)
              exportStarredChat(jid)
            }
          }
        }
        for (const msg of messages) {
          const norm = normalizeMessage(msg)
          if (norm) {
            const mediaFile = store.getMediaFile(msg.key.remoteJid ?? '', norm.id)
            if (mediaFile) norm.mediaFile = mediaFile
            io.emit('message.new', { jid: msg.key.remoteJid, msg: norm })
          }
        }
      } else {
        log.debug('messages', `upsert type=${type} count=${messages.length} (backfill)`)
      }
    })

    sock.ev.on('messages.update', (updates) => {
      log.debug('messages', `update count=${updates.length} (status/receipts/reactions)`)
    })

    sock.ev.on('chats.upsert', (chats) => {
      store.upsertChats(chats)
      log.info('chats', `upsert count=${chats.length}`)
      for (const chat of chats) io.emit('chat.updated', { id: chat.id })
    })

    sock.ev.on('chats.update', (updates) => {
      for (const update of updates) {
        if (update.id) store.mergeChatUpdate(update.id, update)
      }
      log.info('chats', `update count=${updates.length}`)
      for (const update of updates) if (update.id) io.emit('chat.updated', { id: update.id })
    })

    sock.ev.on('chats.delete', (jids) => {
      for (const jid of jids) store.deleteChat(jid)
      log.info('chats', `delete count=${jids.length}`)
      for (const jid of jids) io.emit('chat.deleted', { id: jid })
    })

    sock.ev.on('contacts.upsert', (contacts) => {
      store.upsertContacts(contacts)
      log.debug('contacts', `upsert count=${contacts.length}`)
    })

    sock.ev.on('contacts.update', (updates) => {
      for (const update of updates) if (update.id) store.mergeContactUpdate(update.id, update)
      log.debug('contacts', `update count=${updates.length}`)
    })

    sock.ev.on('groups.upsert', (groups) => {
      for (const group of groups) store.upsertGroup(group)
      log.debug('groups', `upsert count=${groups.length}`)
    })

    sock.ev.on('group-participants.update', ({ id, author, participants, action }) => {
      log.info(
        'groups',
        `participants update: ${action} in ${id} by ${author} (${participants.map((p) => p.id).join(', ')})`
      )
    })
  }

  async function loadOlder(jid: string): Promise<{ requested: boolean; reason: string }> {
    const sock = socket
    if (!sock || !connected) {
      return { requested: false, reason: 'socket not connected' }
    }
    const oldest = store.getOldestMessage(jid)
    if (!oldest) {
      return { requested: false, reason: 'no stored messages for this chat' }
    }
    log.info('history', `requesting older history for ${jid} (oldest stored: ${oldest.key.id})`)
    await sock.fetchMessageHistory(50, oldest.key, toNumber(oldest.messageTimestamp))
    return { requested: true, reason: 'ok' }
  }

  async function refreshGroup(jid: string): Promise<{ subject: string | undefined }> {
    const sock = socket
    if (!sock) return { subject: undefined }
    log.info('groups', `fetching metadata for ${jid}`)
    const meta = await sock.groupMetadata(jid)
    store.upsertGroup(meta)
    return { subject: meta.subject }
  }

  async function stop(): Promise<void> {
    stopped = true
    connected = false
    for (const timer of pendingExports.values()) clearTimeout(timer)
    pendingExports.clear()
    if (reconnectTimer) clearTimeout(reconnectTimer)
    if (socket) {
      try {
        await socket.end(new Error('shutdown'))
      } catch {
        /* ignore */
      }
      socket = null
    }
  }

  async function logout(): Promise<void> {
    const sock = socket
    socket = null
    connected = false
    retryCount = 0
    if (sock) {
      try {
        await sock.logout()
      } catch {
        /* ignore */
      }
    }
    try {
      await rm(authDir, { recursive: true, force: true })
    } catch {
      /* ignore */
    }
    log.info('auth', 'auth directory removed — logged out')
    status.loggedOut = false
    status.me = undefined
    status.qr = undefined
    status.state = 'connecting'
    status.lastDisconnect = undefined
    emitStatus()
    if (!sock && !offline && !stopped) void start()
  }

  function setOffline(on: boolean): void {
    offline = on
    if (on) {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
      if (socket) {
        socket.end(new Error('offline mode'))
        socket = null
      }
      connected = false
      status.state = 'close'
      status.offline = true
      status.lastDisconnect = 'offline mode — viewing saved chats only'
      log.info('socket', 'offline mode enabled — no WhatsApp connection will be kept open')
    } else {
      status.offline = false
      log.info('socket', 'offline mode disabled — starting WhatsApp connection')
    }
    emitStatus()
    if (!on) void start()
  }

  return {
    start,
    stop,
    logout,
    setOffline,
    getSock: () => socket,
    getStatus: () => ({ ...status }),
    isConnected: () => connected,
    loadOlder,
    refreshGroup,
  }
}
