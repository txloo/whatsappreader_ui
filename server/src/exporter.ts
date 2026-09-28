import { createWriteStream, mkdirSync, statSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { pipeline } from 'node:stream/promises'
import {
  downloadMediaMessage,
  extractMessageContent,
  extensionForMediaMessage,
  type WAMessage,
  type WASocket,
} from '@whiskeysockets/baileys'
import { MemoryStore } from './memoryStore.js'
import { log, pinoLogger } from './logger.js'
import { normalizeMessage, type NormalizedMessage } from './normalize.js'
import { toNumber } from './util.js'

/** Grace window subtracted from the latest exported timestamp for `fromLatestExported` anchoring. */
const ANCHOR_GRACE_SEC = 24 * 60 * 60

export interface ExportOptions {
  jids: string[]
  includeMedia: boolean
  fromTs?: number
  toTs?: number
  offline?: boolean
  /** Anchor `fromTs` at the latest already-exported timestamp (minus a 24h grace window) when unset. */
  fromLatestExported?: boolean
}

export interface ExportFailure {
  msgId: string
  type: string
  reason: string
}

export interface ExportSummary {
  chatId: string
  name: string
  isGroup: boolean
  exportDir: string
  messageCount: number
  media: { total: number; downloaded: number; failed: number }
  failures: ExportFailure[]
  upload?: { total: number; uploaded: number; skipped: number }
  ok: boolean
  error?: string
}

export type ExportStage = 'loading' | 'downloading' | 'writing' | 'uploading' | 'done' | 'error'

export interface ExportProgress {
  jid: string
  name: string
  stage: ExportStage
  current?: number
  total?: number
  downloaded?: number
  failed?: number
  error?: string
}

function writeChatJson(data: ExportedChat): string {
  const { messages, ...meta } = data
  const metaStr = JSON.stringify(meta, null, 2)
  const msgLines = messages.map((m) => '    ' + JSON.stringify(m))
  return metaStr.slice(0, -1) + ',\n  "messages": [\n' + msgLines.join(',\n') + '\n  ]\n}'
}

const MEDIA_KEYS = ['imageMessage', 'videoMessage', 'audioMessage', 'documentMessage', 'stickerMessage'] as const

type MediaKey = (typeof MEDIA_KEYS)[number]

interface MediaInfo {
  key: MediaKey
  content: Record<string, unknown> & { mimetype?: string; fileName?: string; fileLength?: number | string }
}

function mediaInfoOf(msg: WAMessage): MediaInfo | null {
  const content = extractMessageContent(msg.message) as Record<string, unknown> | null | undefined
  if (!content) return null
  for (const key of MEDIA_KEYS) {
    const part = content[key]
    if (part && typeof part === 'object') {
      return { key, content: part as MediaInfo['content'] }
    }
  }
  return null
}

function mediaTypeLabel(key: MediaKey): string {
  if (key === 'imageMessage') return 'image'
  if (key === 'videoMessage') return 'video'
  if (key === 'audioMessage') return 'audio'
  if (key === 'documentMessage') return 'document'
  return 'sticker'
}

async function tryDownloadMedia(
  msg: WAMessage,
  mediaInfo: MediaInfo,
  mediaDir: string,
  ts: number,
  id: string,
  sock: WASocket
): Promise<{ status: 'downloaded' | 'expired'; mediaFile?: string; reason?: string }> {
  try {
    const ext = extensionForMediaMessage({ [mediaInfo.key]: mediaInfo.content } as never) || 'bin'
    const relName = `${ts}_${id}.${ext}`
    const destPath = path.join(mediaDir, relName)
    const stream = await downloadMediaMessage(
      msg,
      'stream',
      {},
      { reuploadRequest: sock.updateMediaMessage, logger: pinoLogger }
    )
    if (stream && typeof (stream as NodeJS.ReadableStream).on === 'function') {
      ;(stream as NodeJS.ReadableStream).on('error', () => {
        /* no-op: pipeline handles the error; this listener stops an
           unhandled 'error' event from crashing the process */
      })
    }
    const ws = createWriteStream(destPath)
    ws.on('error', () => {
      /* pipeline handles the error; this listener stops an unhandled
         'error' event from crashing the process */
    })
    await pipeline(stream, ws)
    return { status: 'downloaded', mediaFile: `media/${relName}` }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    return { status: 'expired', reason }
  }
}

function senderJidOf(msg: WAMessage): string {
  return msg.key?.participant || msg.key?.remoteJid || ''
}

export interface ExportedMessage {
  id: string
  ts: number
  fromMe: boolean
  sender: string
  senderName: string | null
  type: string
  text: string
  mediaType: string | null
  mediaMime: string | undefined
  mediaFile: string | undefined
  mediaStatus: 'downloaded' | 'skipped' | 'expired' | null
  raw: WAMessage
}

export interface ExportedChat {
  exportedAt: string
  chat: { id: string; name: string; isGroup: boolean }
  contacts: Record<string, string | null>
  messageCount: number
  mediaCount: { total: number; downloaded: number; failed: number }
  messages: ExportedMessage[]
  range?: { from?: string; to?: string }
}

export async function exportChats(
  store: MemoryStore,
  sock: WASocket | null,
  exportsDir: string,
  options: ExportOptions,
  onProgress?: (p: ExportProgress) => void
): Promise<ExportSummary[]> {
  mkdirSync(exportsDir, { recursive: true })
  const results: ExportSummary[] = []

  for (const jid of options.jids) {
    results.push(await exportChat(store, sock, exportsDir, jid, options, onProgress))
  }

  return results
}

export async function exportChat(
  store: MemoryStore,
  sock: WASocket | null,
  exportsDir: string,
  jid: string,
  options: ExportOptions,
  onProgress?: (p: ExportProgress) => void
): Promise<ExportSummary> {
  const isGroup = jid.endsWith('@g.us')
  const name = isGroup ? store.groupSubject(jid) ?? store.contactName(jid) ?? jid : store.contactName(jid) ?? jid
  const folder = store.canonicalJid(jid)
  const chatDir = path.join(exportsDir, folder)
  const mediaDir = path.join(chatDir, 'media')

  const failures: ExportFailure[] = []
  let mediaTotal = 0
  let mediaDownloaded = 0
  let mediaFailed = 0
  const mediaFiles = new Map<string, string>()

  const progress = (stage: ExportStage, extra?: Partial<ExportProgress>) =>
    onProgress?.({
      jid,
      name,
      stage,
      downloaded: mediaDownloaded,
      failed: mediaFailed,
      ...extra,
    })

  try {
    progress('loading')
    log.info('export', `exporting ${jid} (${name}) to ${folder}`)

    const existing: ExportedMessage[] = []
    let existingContacts: Record<string, string | null> = {}
    let prevFailures: ExportFailure[] = []
    try {
      const chatFile = path.join(chatDir, 'chat.json')
      if (statSync(chatFile).isFile()) {
        const prev = JSON.parse(await fsp.readFile(chatFile, 'utf-8')) as Partial<ExportedChat>
        if (Array.isArray(prev.messages)) existing.push(...prev.messages)
        if (prev.contacts && typeof prev.contacts === 'object') existingContacts = prev.contacts
      }
    } catch {
      /* no valid chat.json yet — full export */
    }
    try {
      const manifestFile = path.join(chatDir, 'manifest.json')
      if (statSync(manifestFile).isFile()) {
        const prev = JSON.parse(await fsp.readFile(manifestFile, 'utf-8')) as { failures?: ExportFailure[] }
        if (Array.isArray(prev.failures)) prevFailures = prev.failures
      }
    } catch {
      /* no manifest yet */
    }

    if (options.offline && existing.length === 0) {
      const error = 'no previously exported data for this chat — connect to WhatsApp to export it'
      log.warn('export', `offline export skipped for ${jid}: ${error}`)
      return {
        chatId: folder,
        name,
        isGroup,
        exportDir: chatDir,
        messageCount: 0,
        media: { total: 0, downloaded: 0, failed: 0 },
        failures: [],
        ok: false,
        error,
      }
    }

    mkdirSync(chatDir, { recursive: true })
    mkdirSync(mediaDir, { recursive: true })

    const seen = new Set(existing.map((m) => m.id))
    const rawMessages = store.getAllMessages(jid)
    let fromTs = options.fromTs
    let toTs = options.toTs
    if (options.fromLatestExported && fromTs === undefined && existing.length > 0) {
      const existingMax = Math.max(...existing.map((m) => m.ts))
      if (Number.isFinite(existingMax)) fromTs = existingMax - ANCHOR_GRACE_SEC
    }
    if (fromTs === undefined || toTs === undefined) {
      let min = Infinity
      let max = -Infinity
      for (const m of rawMessages) {
        const t = toNumber(m.messageTimestamp)
        if (t < min) min = t
        if (t > max) max = t
      }
      for (const m of existing) {
        if (m.ts < min) min = m.ts
        if (m.ts > max) max = m.ts
      }
      if (min <= max) {
        if (fromTs === undefined) fromTs = min
        if (toTs === undefined) toTs = max
      }
    }
    let messages = rawMessages
    if (fromTs !== undefined || toTs !== undefined) {
      messages = messages.filter((m) => {
        const t = toNumber(m.messageTimestamp)
        return (fromTs === undefined || t >= fromTs) && (toTs === undefined || t <= toTs)
      })
    }
    let newCount = 0

    const contacts: Record<string, string | null> = {}
    const exported: ExportedMessage[] = [...existing]

    // Retry media for previously-exported messages that were skipped (e.g. an
    // earlier run with "Include media" off), when media is now requested. Only
    // 'skipped' entries are retried; 'expired' failures are left alone. The
    // requested From/To date range is respected (resolved defaults are not, so
    // fromLatestExported anchoring doesn't limit retries) and entries are
    // updated in place.
    if (options.includeMedia && !options.offline && sock) {
      const rawById = new Map<string, WAMessage>()
      for (const m of rawMessages) {
        if (m.key?.id) rawById.set(m.key.id, m)
      }
      let mediaRetried = 0
      for (let i = 0; i < exported.length; i++) {
        const entry = exported[i]
        if (entry.mediaStatus !== 'skipped') continue
        if (!entry.mediaType) continue
        if (options.fromTs !== undefined && entry.ts < options.fromTs) continue
        if (options.toTs !== undefined && entry.ts > options.toTs) continue
        const raw = rawById.get(entry.id)
        if (!raw) continue
        const mediaInfo = mediaInfoOf(raw)
        if (!mediaInfo) continue
        const label = mediaTypeLabel(mediaInfo.key)
        mediaRetried++
        progress('downloading', { current: mediaRetried, total: exported.length })
        const dl = await tryDownloadMedia(raw, mediaInfo, mediaDir, entry.ts, entry.id, sock)
        if (dl.status === 'downloaded') {
          mediaDownloaded++
          store.setMediaFile(entry.id, dl.mediaFile!)
          exported[i] = {
            ...entry,
            mediaStatus: 'downloaded',
            mediaFile: dl.mediaFile,
            mediaMime: entry.mediaMime ?? mediaInfo.content.mimetype,
          }
          log.info('export', `retried ${label} ${entry.id} -> ${dl.mediaFile}`)
        } else {
          mediaFailed++
          failures.push({ msgId: entry.id, type: label, reason: dl.reason ?? 'download failed' })
          exported[i] = { ...entry, mediaStatus: 'expired' }
          log.warn('export', `retry failed for ${label} ${entry.id}: ${dl.reason}`)
        }
      }
    }

    for (const msg of messages) {
      const norm: NormalizedMessage | null = normalizeMessage(msg)
      if (!norm) continue
      if (seen.has(norm.id)) continue
      if (options.offline) continue
      newCount++

      const sender = senderJidOf(msg)
      const senderKey = sender.replace(/:\d+@/g, '@')
      if (!(senderKey in contacts)) {
        contacts[senderKey] = store.contactName(senderKey) ?? null
      }

      const mediaInfo = mediaInfoOf(msg)
      let mediaType: string | null = null
      let mediaMime: string | undefined
      let mediaStatus: 'downloaded' | 'skipped' | 'expired' | null = null

      if (mediaInfo) {
        mediaTotal++
        const label = mediaTypeLabel(mediaInfo.key)
        mediaType = label
        mediaMime = mediaInfo.content.mimetype

        if (!options.includeMedia) {
          mediaStatus = 'skipped'
        } else if (!sock) {
          mediaFailed++
          const reason = 'not connected to WhatsApp'
          failures.push({ msgId: norm.id, type: label, reason })
          mediaStatus = 'expired'
          log.warn('export', `cannot download ${label} ${norm.id}: ${reason}`)
        } else {
          progress('downloading', { current: mediaDownloaded + mediaFailed + 1, total: messages.length })
          const dl = await tryDownloadMedia(msg, mediaInfo, mediaDir, norm.ts, norm.id, sock)
          if (dl.status === 'downloaded') {
            mediaDownloaded++
            mediaStatus = 'downloaded'
            mediaFiles.set(norm.id, dl.mediaFile!)
            store.setMediaFile(norm.id, dl.mediaFile!)
            log.debug('export', `downloaded ${label} ${norm.id} -> ${dl.mediaFile}`)
          } else {
            mediaFailed++
            failures.push({ msgId: norm.id, type: label, reason: dl.reason ?? 'download failed' })
            mediaStatus = 'expired'
            log.warn('export', `failed to download ${label} ${norm.id}: ${dl.reason}`)
          }
        }
      }

      exported.push({
        id: norm.id,
        ts: norm.ts,
        fromMe: norm.fromMe,
        sender,
        senderName: contacts[senderKey] ?? null,
        type: norm.type,
        text: norm.text,
        mediaType,
        mediaMime,
        mediaFile: mediaFiles.get(norm.id),
        mediaStatus,
        raw: msg,
      })
    }

    progress('writing')
    const mediaAll = exported.filter((m) => m.mediaType !== null)
    mediaTotal = mediaAll.length
    mediaDownloaded = mediaAll.filter((m) => m.mediaStatus === 'downloaded').length
    mediaFailed = mediaAll.filter((m) => m.mediaStatus === 'expired').length
    const range =
      fromTs !== undefined || toTs !== undefined
        ? {
            from: fromTs !== undefined ? new Date(fromTs * 1000).toISOString() : undefined,
            to: toTs !== undefined ? new Date(toTs * 1000).toISOString() : undefined,
          }
        : undefined
    const chatData: ExportedChat = {
      exportedAt: new Date().toISOString(),
      chat: { id: folder, name, isGroup },
      contacts: { ...existingContacts, ...contacts },
      messageCount: exported.length,
      mediaCount: { total: mediaTotal, downloaded: mediaDownloaded, failed: mediaFailed },
      messages: exported,
      range,
    }
    await fsp.writeFile(path.join(chatDir, 'chat.json'), writeChatJson(chatData), 'utf-8')
    await fsp.writeFile(
      path.join(chatDir, 'manifest.json'),
      JSON.stringify(
        {
          exportedAt: chatData.exportedAt,
          chatId: folder,
          name,
          isGroup,
          exportDir: chatDir,
          messageCount: exported.length,
          media: { total: mediaTotal, downloaded: mediaDownloaded, failed: mediaFailed },
          range,
          failures: [...prevFailures, ...failures],
        },
        null,
        2
      ),
      'utf-8'
    )

    const allFailures = [...prevFailures, ...failures]
    log.info(
      'export',
      `done ${folder}: ${exported.length} messages (${newCount} new), ${mediaDownloaded}/${mediaTotal} media, ${mediaFailed} failed`
    )
    progress('done')
    return {
      chatId: folder,
      name,
      isGroup,
      exportDir: chatDir,
      messageCount: exported.length,
      media: { total: mediaTotal, downloaded: mediaDownloaded, failed: mediaFailed },
      failures: allFailures,
      ok: true,
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    log.error('export', `export failed for ${jid}: ${reason}`)
    progress('error', { error: reason })
    return {
      chatId: folder,
      name,
      isGroup,
      exportDir: chatDir,
      messageCount: 0,
      media: { total: mediaTotal, downloaded: mediaDownloaded, failed: mediaFailed },
      failures,
      ok: false,
      error: reason,
    }
  }
}
