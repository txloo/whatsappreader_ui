import { randomUUID } from 'node:crypto'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { getFirebase, type FirebaseServices } from './firebase.js'
import { log } from './logger.js'
import { typeLabel } from './normalize.js'
import type { ExportedChat } from './exporter.js'

export interface UploadStats {
  total: number
  uploaded: number
  skipped: number
}

export async function listFirebaseProjects(): Promise<{ id: string; name: string }[]> {
  const fb = getFirebase()
  if (!fb) return []
  const snap = await fb.db.collection('projects').get()
  return snap.docs.map((doc) => ({
    id: doc.id,
    name: String((doc.data() as { name?: unknown }).name ?? doc.id),
  }))
}

export interface UploadRange {
  fromTs?: number
  toTs?: number
}

export async function uploadChatExport(
  chatDir: string,
  chatId: string,
  projectId: string,
  onProgress?: (done: number, total: number) => void,
  range?: UploadRange
): Promise<UploadStats> {
  const fb = getFirebase()
  if (!fb) throw new Error('firebase not configured')

  const chat = JSON.parse(await fsp.readFile(path.join(chatDir, 'chat.json'), 'utf-8')) as ExportedChat

  const existing = await fb.db
    .collection('update_info')
    .where('chatId', '==', chatId)
    .select('messageId')
    .get()
  const seen = new Set<string>()
  existing.forEach((doc) => {
    const messageId = (doc.data() as { messageId?: string }).messageId
    if (messageId) seen.add(messageId)
  })

  const inRange =
    range === undefined
      ? chat.messages
      : chat.messages.filter(
          (msg) =>
            (range.fromTs === undefined || msg.ts >= range.fromTs) &&
            (range.toTs === undefined || msg.ts <= range.toTs)
        )

  const uploadable = inRange.filter((msg) => {
    const type = typeLabel(msg.type)
    if (type === 'text') return true
    return (type === 'image' || type === 'video') && msg.mediaStatus === 'downloaded'
  })

  const toUpload = uploadable.filter((msg) => !seen.has(msg.id))
  let uploaded = 0
  for (const [i, msg] of toUpload.entries()) {
    await uploadMessage(fb, chatDir, chatId, projectId, msg)
    uploaded++
    onProgress?.(i + 1, toUpload.length)
  }

  log.info('firebase', `uploaded ${uploaded}/${toUpload.length} new messages for ${chatId}`)
  return { total: uploadable.length, uploaded, skipped: uploadable.length - uploaded }
}

async function uploadMessage(
  fb: FirebaseServices,
  chatDir: string,
  chatId: string,
  projectId: string,
  msg: ExportedChat['messages'][number]
): Promise<void> {
  const type = typeLabel(msg.type)
  const docId = randomUUID()
  const base = {
    type,
    chatId,
    messageId: msg.id,
    projectId,
    text: msg.text,
    createdAt: new Date(msg.ts * 1000),
    senderName: null,
  }

  if (type === 'text' || !msg.mediaFile) {
    await fb.db.collection('update_info').doc(docId).set(base)
    return
  }

  const file = msg.mediaFile
  const data = await fsp.readFile(path.join(chatDir, file))
  const storagePath = `updates/${docId}/${msg.id}${path.extname(file)}`
  const token = randomUUID()
  await fb.bucket.file(storagePath).save(data, {
    contentType: msg.mediaMime,
    metadata: { metadata: { firebaseStorageDownloadTokens: token } },
  })
  await fb.db.collection('update_info').doc(docId).set({
    ...base,
    storagePath,
    fileName: path.basename(file),
    fileSize: data.length,
    mimeType: msg.mediaMime,
    url: `https://firebasestorage.googleapis.com/v0/b/${fb.bucket.name}/o/${encodeURIComponent(
      storagePath
    )}?alt=media&token=${token}`,
  })
}
