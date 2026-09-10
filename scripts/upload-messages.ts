import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { initializeApp, cert, getApps, type ServiceAccount } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'

const args = process.argv.slice(2)
const live = args.includes('--live')
const listProjects = args.includes('--list') || args.includes('--projects')

const idsFileArg = args.find((a) => !a.startsWith('--'))

if (listProjects && idsFileArg) {
  console.error('--list/--projects cannot be combined with an ids file.')
  process.exit(1)
}

if (!listProjects && !idsFileArg) {
  console.error('Usage:')
  console.error('  tsx scripts/upload-messages.ts --list')
  console.error('  tsx scripts/upload-messages.ts <idsFile> [--live]')
  console.error('  <idsFile>  UTF-8 text file with @project / @chat tags and message IDs (see scripts/kumfatt_project2_msgids.txt)')
  console.error('  --live     actually upload (default is a dry run with no writes)')
  process.exit(1)
}

// ── Parse the ids file ───────────────────────────────────────────────────────

interface ParsedFile {
  projectId: string
  chatId: string
  messageIds: string[]
}

function parseIdsFile(filePath: string): ParsedFile {
  const raw = readFileSync(filePath, 'utf-8')
  let projectId = ''
  let chatId = ''
  const messageIds: string[] = []

  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith('#')) continue
    if (trimmed.startsWith('@')) {
      const m = trimmed.match(/^@(\w+)\s*[=\s]?\s*(.*)$/)
      if (m) {
        const tag = m[1].toLowerCase()
        const value = m[2].trim()
        if (tag === 'project' && value) projectId = value
        else if (tag === 'chat' && value) chatId = value
      }
      continue
    }
    messageIds.push(trimmed)
  }

  if (!projectId) {
    console.error('Missing required "@project <UID>" tag in the ids file.')
    process.exit(1)
  }
  if (!chatId) chatId = '120363220762219930@g.us'

  return { projectId, chatId, messageIds }
}

const credPath = path.resolve(process.cwd(), 'reportbuilder-180eb-6dcc514dad48.json')
const account = JSON.parse(readFileSync(credPath, 'utf-8')) as ServiceAccount & { project_id?: string }
const app = getApps()[0] ?? initializeApp({ credential: cert(account) })
const db = getFirestore(app)
const bucketName = `${account.project_id ?? 'reportbuilder-180eb'}.firebasestorage.app`
const bucket = getStorage(app).bucket(bucketName)

if (listProjects) {
  console.log('Firebase project:', account.project_id ?? 'unknown')
  console.log('Listing projects in the "projects" collection:')
  console.log()
  ;(async () => {
    const snap = await db.collection('projects').get()
    if (snap.size === 0) {
      console.log('  No projects found.')
      process.exit(0)
    }
    for (const doc of snap.docs) {
      const name = String((doc.data() as { name?: unknown }).name ?? '(no name)')
      console.log(`  ${doc.id}\t${name}`)
    }
    console.log()
    console.log('Copy the first column (the id) into the "@project" tag of the ids file.')
    process.exit(0)
  })().catch((err) => {
    console.error('Fatal error:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  })
} else {
  const idsFile = path.resolve(process.cwd(), idsFileArg)
  const parsed = parseIdsFile(idsFile)
  void main(parsed)
}

// ── Types & helpers (mirror server/src/normalize.ts + firebaseSync.ts) ───────

const TYPE_LABELS: Record<string, string> = {
  conversation: 'text',
  extendedTextMessage: 'text',
  imageMessage: 'image',
  videoMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  stickerMessage: 'sticker',
  locationMessage: 'location',
  contactMessage: 'contact',
  contactsArrayMessage: 'contacts',
  pollCreationMessage: 'poll',
  pollUpdateMessage: 'poll vote',
  reactMessage: 'reaction',
  groupInviteMessage: 'group invite',
  buttonsMessage: 'buttons',
  templateMessage: 'template',
  listMessage: 'list',
  productMessage: 'product',
  orderMessage: 'order',
  protocolMessage: 'system',
  callLogMessage: 'call',
}

function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type
}

interface ExportedMessage {
  id: string
  ts: number
  type: string
  text: string
  mediaType: string | null
  mediaMime?: string
  mediaFile?: string
  mediaStatus: 'downloaded' | 'skipped' | 'expired' | null
}

interface ExportedChat {
  chat: { id: string }
  messages: ExportedMessage[]
}

async function readChat(chatId: string): Promise<Map<string, ExportedMessage>> {
  const chatFile = path.resolve(process.cwd(), 'server', 'data', 'exports', chatId, 'chat.json')
  const chat = JSON.parse(await fsp.readFile(chatFile, 'utf-8')) as ExportedChat
  const byId = new Map<string, ExportedMessage>()
  for (const m of chat.messages) byId.set(m.id, m)
  return byId
}

async function fetchUploadedMessageIds(chatId: string): Promise<Set<string>> {
  const existing = await db
    .collection('update_info')
    .where('chatId', '==', chatId)
    .select('messageId')
    .get()
  const seen = new Set<string>()
  existing.forEach((doc) => {
    const messageId = (doc.data() as { messageId?: string }).messageId
    if (messageId) seen.add(messageId)
  })
  return seen
}

// ── Upload logic (mirrors server/src/firebaseSync.ts uploadMessage) ─────────

async function uploadMessage(
  chatDir: string,
  chatId: string,
  projectId: string,
  msg: ExportedMessage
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
    await db.collection('update_info').doc(docId).set(base)
    return
  }

  const file = msg.mediaFile
  const data = await fsp.readFile(path.join(chatDir, file))
  const storagePath = `updates/${docId}/${msg.id}${path.extname(file)}`
  const token = randomUUID()
  await bucket.file(storagePath).save(data, {
    contentType: msg.mediaMime,
    metadata: { metadata: { firebaseStorageDownloadTokens: token } },
  })
  await db.collection('update_info').doc(docId).set({
    ...base,
    storagePath,
    fileName: path.basename(file),
    fileSize: data.length,
    mimeType: msg.mediaMime,
    url: `https://firebasestorage.googleapis.com/v0/b/${bucket.name}/o/${encodeURIComponent(
      storagePath
    )}?alt=media&token=${token}`,
  })
}

// ── Main ─────────────────────────────────────────────────────────────────────

async function main(parsed: ParsedFile) {
  const { projectId, chatId, messageIds } = parsed

  console.log(`Firebase project: ${account.project_id ?? 'unknown'}`)
  console.log(`Storage bucket:   ${bucket.name}`)
  console.log(`Mode:             ${live ? 'LIVE UPLOAD' : 'DRY RUN (no writes)'}`)
  console.log(`Project UID:      ${projectId}`)
  console.log(`Chat id:          ${chatId}`)
  console.log(`Ids file:         ${idsFileArg}`)
  console.log(`Message IDs:      ${messageIds.length}`)
  console.log()

  const chatDir = path.resolve(process.cwd(), 'server', 'data', 'exports', chatId)
  const chatById = await readChat(chatId)

  const notFound: string[] = []
  const resolved: ExportedMessage[] = []
  for (const id of messageIds) {
    const msg = chatById.get(id)
    if (!msg) notFound.push(id)
    else resolved.push(msg)
  }

  const uploadedIds = await fetchUploadedMessageIds(chatId)
  const alreadyUploaded: ExportedMessage[] = []
  const toProcess: ExportedMessage[] = []
  for (const msg of resolved) {
    if (uploadedIds.has(msg.id)) alreadyUploaded.push(msg)
    else toProcess.push(msg)
  }

  if (notFound.length) {
    console.log('Not found in export:')
    for (const id of notFound) console.log(`  ${id}`)
    console.log()
  }

  console.log(
    `Resolved ${resolved.length}, not found ${notFound.length}, already uploaded ${alreadyUploaded.length}`
  )
  for (const msg of alreadyUploaded) {
    console.log(`  [skip  already] ${msg.id}`)
  }
  console.log()
  console.log(`Would upload ${toProcess.length} message(s):`)

  let uploaded = 0
  for (const msg of toProcess) {
    const type = typeLabel(msg.type)
    const uploadable =
      type === 'text' || ((type === 'image' || type === 'video') && msg.mediaStatus === 'downloaded')
    if (!uploadable) {
      console.log(`  [skip  not-uploadable] ${msg.id} (${type}, mediaStatus=${msg.mediaStatus})`)
      continue
    }
    if (!live) {
      console.log(`  [dry-run] ${msg.id} (${type})${msg.mediaFile ? ' + media ' + msg.mediaFile : ''}`)
      continue
    }
    await uploadMessage(chatDir, chatId, projectId, msg)
    uploaded++
    console.log(`  [uploaded] ${msg.id} (${type})`)
  }

  console.log()
  console.log(
    `Done. listed=${messageIds.length} resolved=${resolved.length} not-found=${notFound.length} already-uploaded=${alreadyUploaded.length} ${
      live ? `uploaded=${uploaded}` : 'would-upload (dry run)'
    }.`
  )
}
