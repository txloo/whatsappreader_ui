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
import { log, clearLogBuffer, getLogBuffer } from './logger.js'
import { normalizeMessage } from './normalize.js'
import { toNumber } from './util.js'
import { translateMessages, loadTranslations, type TranslationMap } from './translator.js'
import { chat as llmChat, clearHistory as llmClearHistory, countMessagesInRange, readSortedFiles, readSessionHistory, deleteSortedFile, updateSortedProject } from './llmChat.js'
import { parseSortedHeaders } from './llmTools.js'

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
      for (const result of results) {
        if (result.ok) io.emit('media.updated', { jid: result.chatId })
      }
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

  // ── LLM Chat ─────────────────────────────────────────────────────────────

  router.get('/llm/starred-chats', (_req, res) => {
    const starredChats = starred.list().map((s) => ({
      jid: s.jid,
      name: s.name || s.jid,
    }))
    res.json({ chats: starredChats })
  })

  router.get('/llm/count', (req, res) => {
    const chatJid = typeof req.query.chatJid === 'string' ? req.query.chatJid : ''
    if (!chatJid) {
      res.status(400).json({ error: 'chatJid is required' })
      return
    }
    const fromTs = req.query.fromTs !== undefined ? toNumber(req.query.fromTs) : undefined
    let toTs = req.query.toTs !== undefined ? toNumber(req.query.toTs) : undefined
    if (toTs === undefined) {
      const now = new Date()
      toTs =
        Date.parse(
          `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}T23:59:59.999Z`
        ) / 1000
    }
    const canonical = store.canonicalJid(chatJid)
    res.json({ chatJid: canonical, count: countMessagesInRange(store, canonical, fromTs, toTs) })
  })

  router.post('/llm/chat', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { message?: unknown; chatJid?: unknown; sessionId?: unknown; fromTs?: unknown; toTs?: unknown }
      const message = typeof body.message === 'string' ? body.message.trim() : ''
      const chatJid = typeof body.chatJid === 'string' ? body.chatJid : ''
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId.trim() : ''
      const fromTs = body.fromTs !== undefined ? toNumber(body.fromTs) : undefined
      const toTs = body.toTs !== undefined ? toNumber(body.toTs) : undefined

      if (!message) {
        res.status(400).json({ error: 'message is required' })
        return
      }
      if (!chatJid) {
        res.status(400).json({ error: 'chatJid is required' })
        return
      }
      if (!sessionId) {
        res.status(400).json({ error: 'sessionId is required' })
        return
      }

      let projects: { id: string; name: string }[] = []
      try {
        projects = await listFirebaseProjects()
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        log.error('firebase', `failed to list Firebase projects — continuing without them: ${msg}`)
      }
      const result = await llmChat(sessionId, message, chatJid, store, projects, fromTs, toTs, (content) => {
        io.emit('llm.response', { sessionId, content })
      })

      res.json(result)
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error('llm', `chat error: ${msg}`)
      res.status(500).json({ error: msg })
    }
  })

  router.delete('/llm/chat', (req, res) => {
    const sessionId = typeof (req.body ?? {}).sessionId === 'string' ? (req.body as { sessionId: string }).sessionId.trim() : ''
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required' })
      return
    }
    llmClearHistory(sessionId)
    res.json({ ok: true })
  })

  router.get('/llm/chat/history', (req, res) => {
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId.trim() : ''
    if (!sessionId) {
      res.status(400).json({ error: 'sessionId is required' })
      return
    }
    res.json({ messages: readSessionHistory(sessionId) })
  })

  router.get('/llm/sorted', (_req, res) => {
    const sorted = readSortedFiles()
    const enriched = sorted.map((s) => {
      const resolved = s.messageIds.map((id) => {
        const raw = store.getMessage(s.chatJid, id)
        if (!raw) return null
        const norm = normalizeMessage(raw)
        if (!norm) return null
        const mediaFile = store.getMediaFile(s.chatJid, norm.id)
        if (mediaFile) norm.mediaFile = mediaFile
        return norm
      })
      return { ...s, resolvedCount: resolved.filter((m) => m !== null).length, messages: resolved }
    })
    res.json({ projects: enriched })
  })

  router.delete('/llm/sorted', (req, res) => {
    const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : ''
    const chatJid = typeof req.query.chatJid === 'string' ? req.query.chatJid.trim() : ''
    if (!chatJid) {
      res.status(400).json({ error: 'chatJid is required' })
      return
    }
    const deleted = deleteSortedFile(projectId, chatJid)
    res.json({ ok: true, deleted })
  })

  router.post('/llm/sorted/project', (req, res) => {
    const body = (req.body ?? {}) as { projectId?: unknown; chatJid?: unknown; newProjectId?: unknown }
    const projectId = typeof body.projectId === 'string' ? body.projectId.trim() : ''
    const chatJid = typeof body.chatJid === 'string' ? body.chatJid.trim() : ''
    const newProjectId = typeof body.newProjectId === 'string' ? body.newProjectId.trim() : ''
    if (!chatJid) {
      res.status(400).json({ error: 'chatJid is required' })
      return
    }
    const updated = updateSortedProject(projectId, chatJid, newProjectId)
    res.json({ ok: true, updated })
  })

  router.post('/llm/upload', async (_req, res) => {
    try {
      const { readFileSync: read, readdirSync: readdir, existsSync } = await import('node:fs')
      const { randomUUID } = await import('node:crypto')
      const fb = (await import('./firebase.js')).getFirebase()

      if (!fb) {
        res.status(400).json({ error: 'firebase not configured' })
        return
      }

      const sortedDir = path.resolve(process.cwd(), 'data', 'sorted')
      if (!existsSync(sortedDir)) {
        res.json({ results: [] })
        return
      }

      const files = readdir(sortedDir).filter((f: string) => f.endsWith('.txt'))
      const results: { projectId: string; uploaded: number; skipped: number }[] = []

      for (const file of files) {
        const raw = read(path.join(sortedDir, file), 'utf-8')
        const { projectId, chatJid } = parseSortedHeaders(raw)
        const messageIds = raw
          .split(/\r?\n/)
          .filter((l) => {
            const t = l.trim()
            return t && !t.startsWith('@') && !t.startsWith('#')
          })
          .map((l) => l.trim())

        if (!projectId || !chatJid || !messageIds.length) continue

        const chatFile = path.join(exportsDir, chatJid, 'chat.json')
        if (!existsSync(chatFile)) continue

        const chatData = JSON.parse(read(chatFile, 'utf-8')) as {
          messages: { id: string; ts: number; type: string; text: string; mediaFile?: string; mediaStatus?: string }[]
        }
        const msgMap = new Map(chatData.messages.map((m) => [m.id, m]))

        const existing = await fb.db
          .collection('update_info')
          .where('chatId', '==', chatJid)
          .select('messageId')
          .get()
        const seen = new Set<string>()
        existing.forEach((doc) => {
          const messageId = (doc.data() as { messageId?: string }).messageId
          if (messageId) seen.add(messageId)
        })

        let uploaded = 0
        let skipped = 0

        for (const msgId of messageIds) {
          if (seen.has(msgId)) { skipped++; continue }
          const msg = msgMap.get(msgId)
          if (!msg) { skipped++; continue }

          const type = msg.type === 'conversation' || msg.type === 'extendedTextMessage' ? 'text'
            : msg.type === 'imageMessage' ? 'image'
            : msg.type === 'videoMessage' ? 'video'
            : msg.type

          const isUploadable = type === 'text' || ((type === 'image' || type === 'video') && msg.mediaStatus === 'downloaded')
          if (!isUploadable) { skipped++; continue }

          const docId = randomUUID()
          const base = {
            type,
            chatId: chatJid,
            messageId: msgId,
            projectId,
            text: msg.text,
            createdAt: new Date(msg.ts * 1000),
            senderName: null,
          }

          if (type === 'text' || !msg.mediaFile) {
            await fb.db.collection('update_info').doc(docId).set(base)
          } else {
            const chatDir = path.join(exportsDir, chatJid)
            const { readFileSync } = await import('node:fs')
            const { join, extname, basename } = await import('node:path')
            const data = readFileSync(join(chatDir, msg.mediaFile))
            const storagePath = `updates/${docId}/${msgId}${extname(msg.mediaFile)}`
            const token = randomUUID()
            await fb.bucket.file(storagePath).save(data, {
              metadata: { metadata: { firebaseStorageDownloadTokens: token } },
            })
            await fb.db.collection('update_info').doc(docId).set({
              ...base,
              storagePath,
              fileName: basename(msg.mediaFile),
              fileSize: data.length,
              url: `https://firebasestorage.googleapis.com/v0/b/${fb.bucket.name}/o/${encodeURIComponent(storagePath)}?alt=media&token=${token}`,
            })
          }
          uploaded++
        }

        results.push({ projectId, uploaded, skipped })
      }

      res.json({ results })
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      log.error('llm', `upload error: ${msg}`)
      res.status(500).json({ error: msg })
    }
  })

  return router
}
