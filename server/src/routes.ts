import { Router } from 'express'
import { existsSync, readdirSync, readFileSync, createReadStream } from 'node:fs'
import path from 'node:path'
import type { Server as IOServer } from 'socket.io'
import type { BaileysService } from './baileys.js'
import { exportChat, exportChats } from './exporter.js'
import { isFirebaseConfigured } from './firebase.js'
import { listFirebaseProjects, uploadChatExport } from './firebaseSync.js'
import { MemoryStore } from './memoryStore.js'
import { StarredStore } from './starred.js'
import { clearLogBuffer, getLogBuffer } from './logger.js'
import { normalizeMessage } from './normalize.js'
import { toNumber } from './util.js'
import { translateMessages, loadTranslations, type TranslationMap } from './translator.js'

export interface RouteContext {
  store: MemoryStore
  baileys: BaileysService
  io: IOServer
  exportsDir: string
  starred: StarredStore
}

export function createRouter(ctx: RouteContext): Router {
  const { store, baileys, io, exportsDir, starred } = ctx
  const router = Router()

  router.get('/status', (_req, res) => {
    res.json({
      status: baileys.getStatus(),
      connected: baileys.isConnected(),
      stats: store.stats(),
    })
  })

  router.get('/logs', (_req, res) => {
    res.json({ logs: getLogBuffer() })
  })

  router.delete('/logs', (_req, res) => {
    clearLogBuffer()
    res.json({ ok: true })
  })

  router.get('/chats', (_req, res) => {
    const summaries = store.listChats()
    const byId = new Map<string, (typeof summaries)[number]>(summaries.map((c) => [c.id, c]))
    for (const s of starred.list()) {
      const existing = byId.get(s.jid)
      if (existing) {
        existing.starred = true
      } else {
        const isGroup = s.jid.endsWith('@g.us')
        byId.set(s.jid, {
          id: s.jid,
          name: s.name || s.jid,
          isGroup,
          lastMessageTs: 0,
          unread: 0,
          preview: '',
          type: '',
          starred: true,
        })
      }
    }
    const offline = baileys.getStatus().offline === true
    const chats = [...byId.values()].filter(
      (c) => !offline || c.starred || existsSync(path.join(exportsDir, c.id))
    )
    chats.sort(
      (a, b) => (b.starred ? 1 : 0) - (a.starred ? 1 : 0) || b.lastMessageTs - a.lastMessageTs
    )
    res.json({ chats })
  })

  router.post('/chats/:jid/star', async (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    if (!jid) {
      res.status(400).json({ error: 'invalid chat id' })
      return
    }
    const body = (req.body ?? {}) as { starred?: unknown; name?: unknown }
    const starredFlag = body.starred === true
    const name = typeof body.name === 'string' ? body.name : undefined
    await starred.set(jid, starredFlag, name)
    if (starredFlag && baileys.isConnected()) {
      const sock = baileys.getSock()
      if (sock) {
        void exportChat(store, sock, exportsDir, jid, {
          jids: [jid],
          includeMedia: true,
          offline: false,
        }).catch(() => {})
      }
    }
    res.json({ ok: true, starred: starredFlag })
  })

  router.get('/chats/:jid', async (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const summary = store.listChats().find((c) => c.id === jid)
    if (!summary) {
      res.status(404).json({ error: 'chat not found' })
      return
    }
    let avatarUrl: string | undefined
    try {
      avatarUrl = await baileys.getSock()?.profilePictureUrl(jid, 'preview')
    } catch {
      avatarUrl = undefined
    }
    res.json({ ...summary, starred: starred.isStarred(jid), avatarUrl })
  })

  router.get('/chats/:jid/messages', (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const limit = Math.min(Number(req.query.limit ?? 50) || 50, 200)
    const before = req.query.before ? toNumber(req.query.before) : undefined
    const raw = store.getMessages(jid, limit, before)
    const messages = raw
      .map((m) => {
        const norm = normalizeMessage(m)
        if (norm) {
          const mediaFile = store.getMediaFile(jid, norm.id)
          if (mediaFile) norm.mediaFile = mediaFile
        }
        return norm
      })
      .filter((m): m is NonNullable<typeof m> => m !== null)
    res.json({ messages, hasMore: messages.length === limit })
  })

  router.get('/media/:jid/:msgId', (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const msgId = decodeURIComponent(req.params.msgId)
    const mediaFile = store.getMediaFile(jid, msgId)
    if (!mediaFile) {
      res.status(404).json({ error: 'media not found' })
      return
    }
    const filePath = path.join(exportsDir, jid, mediaFile)
    if (!existsSync(filePath)) {
      res.status(404).json({ error: 'media file missing from disk' })
      return
    }
    res.sendFile(filePath)
  })

  router.post('/chats/:jid/load-older', async (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const result = await baileys.loadOlder(jid)
    res.json(result)
  })

  router.get('/contacts/:jid', (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const chat = store.getChat(jid)
    res.json({
      id: jid,
      name: chat?.name ?? store.contactName(jid) ?? undefined,
      isGroup: jid.endsWith('@g.us'),
      groupSubject: jid.endsWith('@g.us') ? store.groupSubject(jid) ?? undefined : undefined,
    })
  })

  router.post('/groups/:jid/refresh', async (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const result = await baileys.refreshGroup(jid)
    res.json(result)
  })

  router.post('/logout', async (_req, res) => {
    await baileys.logout()
    res.json({ ok: true })
  })

  router.post('/login', async (_req, res) => {
    baileys.setOffline(false)
    res.json({ ok: true })
  })

  router.post('/offline', async (_req, res) => {
    baileys.setOffline(true)
    res.json({ ok: true, offline: true })
  })

  router.post('/export', async (req, res) => {
    const body = (req.body ?? {}) as { jids?: unknown; includeMedia?: unknown; projectId?: unknown; fromTs?: unknown; toTs?: unknown }
    const jids = Array.isArray(body.jids) ? body.jids.filter((j): j is string => typeof j === 'string') : []
    const includeMedia = body.includeMedia !== false
    const projectId = typeof body.projectId === 'string' && body.projectId ? body.projectId : undefined
    const fromTs = body.fromTs !== undefined ? toNumber(body.fromTs) : undefined
    const toTs = body.toTs !== undefined ? toNumber(body.toTs) : undefined
    if (jids.length === 0) {
      res.status(400).json({ error: 'jids must be a non-empty array of chat ids' })
      return
    }
    const sock = includeMedia ? baileys.getSock() : null
    const offline = baileys.getStatus().offline === true
    try {
      const results = await exportChats(
        store,
        sock,
        exportsDir,
        { jids, includeMedia, fromTs, toTs, offline },
        (p) => io.emit('export.progress', p)
      )
      if (projectId) {
        for (const result of results) {
          if (!result.ok) continue
          const upload = await uploadChatExport(
            result.exportDir,
            result.chatId,
            projectId,
            (done, total) => {
              io.emit('export.progress', {
                jid: result.chatId,
                name: result.name,
                stage: 'uploading',
                current: done,
                total,
              })
            },
            { fromTs, toTs }
          )
          result.upload = upload
        }
      }
      io.emit('export.done', { results })
      res.json({ results })
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.get('/firebase/projects', async (_req, res) => {
    try {
      const projects = await listFirebaseProjects()
      res.json({ configured: isFirebaseConfigured(), projects })
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.get('/exports', (_req, res) => {
    if (!existsSync(ctx.exportsDir)) {
      res.json({ exports: [] })
      return
    }
    const entries = readdirSync(ctx.exportsDir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => {
        const dir = path.join(ctx.exportsDir, e.name)
        let manifest: unknown = null
        try {
          manifest = JSON.parse(readFileSync(path.join(dir, 'manifest.json'), 'utf-8'))
        } catch {
          /* no manifest yet */
        }
        return { name: e.name, path: dir, manifest }
      })
    res.json({ exports: entries })
  })

  router.get('/translations/:jid', async (req, res) => {
    const jid = store.canonicalJid(decodeURIComponent(req.params.jid))
    const lang = typeof req.query.lang === 'string' ? req.query.lang : 'en'
    const chatDir = path.join(exportsDir, jid)
    const translations = await loadTranslations(chatDir, lang)
    res.json({ translations })
  })

  router.post('/translate', async (req, res) => {
    const body = (req.body ?? {}) as { jid?: unknown; msgIds?: unknown; texts?: unknown; lang?: unknown; sourceLang?: unknown }
    const jid = typeof body.jid === 'string' ? store.canonicalJid(body.jid) : null
    const msgIds = Array.isArray(body.msgIds) ? body.msgIds.filter((x): x is string => typeof x === 'string') : []
    const texts = Array.isArray(body.texts) ? body.texts.filter((x): x is string => typeof x === 'string') : []
    const lang = typeof body.lang === 'string' ? body.lang : 'en'
    const sourceLang = typeof body.sourceLang === 'string' ? body.sourceLang : undefined

    if (!jid || msgIds.length === 0 || msgIds.length !== texts.length) {
      res.status(400).json({ error: 'jid, msgIds, and texts (same length) are required' })
      return
    }

    const chatDir = path.join(exportsDir, jid)
    try {
      const result = await translateMessages(
        chatDir,
        lang,
        msgIds.map((id, i) => ({ id, text: texts[i] })),
        sourceLang,
        (done, total) => io.emit('translate.progress', { jid, done, total })
      )
      res.json({ translations: result })
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.post('/translate/chat', async (req, res) => {
    const body = (req.body ?? {}) as { jid?: unknown; lang?: unknown; sourceLang?: unknown }
    const jid = typeof body.jid === 'string' ? store.canonicalJid(body.jid) : null
    const lang = typeof body.lang === 'string' ? body.lang : 'en'
    const sourceLang = typeof body.sourceLang === 'string' ? body.sourceLang : undefined

    if (!jid) {
      res.status(400).json({ error: 'jid is required' })
      return
    }

    const chatDir = path.join(exportsDir, jid)
    try {
      const rawMessages = store.getAllMessages(jid)
      const messages = rawMessages
        .map((m) => {
          const norm = normalizeMessage(m)
          if (!norm || !norm.text) return null
          return { id: norm.id, text: norm.text }
        })
        .filter((m): m is { id: string; text: string } => m !== null)

      if (messages.length === 0) {
        res.status(400).json({ error: 'no text messages found for this chat' })
        return
      }

      const result = await translateMessages(
        chatDir,
        lang,
        messages,
        sourceLang,
        (done, total) => io.emit('translate.progress', { jid, done, total })
      )
      io.emit('translate.done', { jid, lang, count: Object.keys(result).length })
      res.json({ translations: result, count: Object.keys(result).length })
    } catch (error) {
      res.status(500).json({ error: error instanceof Error ? error.message : String(error) })
    }
  })

  router.get('/stats', (_req, res) => {
    res.json(store.stats())
  })

  return router
}
