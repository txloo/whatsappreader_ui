import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')

interface OldMedia {
  type: string
  mime?: string
  fileName?: string
  size?: number
  file?: string
  status: 'downloaded' | 'skipped' | 'expired'
}

interface OldMessage {
  id: string
  ts: number
  fromMe: boolean
  sender: string
  senderName: string | null
  type: string
  text: string
  media: OldMedia | null
  raw: unknown
}

interface NewMessage {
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
  raw: unknown
}

interface ChatData {
  exportedAt: string
  chat: { id: string; name: string; isGroup: boolean }
  contacts: Record<string, string | null>
  messageCount: number
  mediaCount: { total: number; downloaded: number; failed: number }
  messages: OldMessage[] | NewMessage[]
  range?: { from?: string; to?: string }
}

function writeChatJson(data: ChatData): string {
  const { messages, ...meta } = data
  const metaStr = JSON.stringify(meta, null, 2)
  const msgLines = messages.map((m) => '    ' + JSON.stringify(m))
  return metaStr.slice(0, -1) + ',\n  "messages": [\n' + msgLines.join(',\n') + '\n  ]\n}'
}

function isFlat(msg: NewMessage | OldMessage): msg is NewMessage {
  return 'mediaType' in msg || ('media' in msg && (msg as OldMessage).media === undefined)
}

const exportsDir = path.resolve(process.cwd(), 'server', 'data', 'exports')
let folders: string[]
try {
  folders = readdirSync(exportsDir, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name)
} catch {
  console.log('No exports directory found.')
  process.exit(0)
}

let converted = 0
let skipped = 0
let errors = 0

for (const folder of folders) {
  const chatFile = path.join(exportsDir, folder, 'chat.json')
  try {
    if (!statSync(chatFile).isFile()) continue
  } catch {
    continue
  }

  try {
    const raw = readFileSync(chatFile, 'utf-8')
    const data = JSON.parse(raw) as ChatData

    if (data.messages.length > 0 && isFlat(data.messages[0])) {
      console.log(`  ${folder}: already flat, skipping`)
      skipped++
      continue
    }

    const newMessages: NewMessage[] = (data.messages as OldMessage[]).map((m) => ({
      id: m.id,
      ts: m.ts,
      fromMe: m.fromMe,
      sender: m.sender,
      senderName: m.senderName,
      type: m.type,
      text: m.text,
      mediaType: m.media?.type ?? null,
      mediaMime: m.media?.mime,
      mediaFile: m.media?.file,
      mediaStatus: m.media?.status ?? null,
      raw: m.raw,
    }))

    const newData: ChatData = {
      exportedAt: data.exportedAt,
      chat: data.chat,
      contacts: data.contacts,
      messageCount: data.messageCount,
      mediaCount: data.mediaCount,
      messages: newMessages,
      range: data.range,
    }

    const json = writeChatJson(newData)

    if (dryRun) {
      const oldLines = raw.split('\n').length
      const newLines = json.split('\n').length
      console.log(`  ${folder}: would convert — ${oldLines} -> ${newLines} lines (${newMessages.length} msgs)`)
    } else {
      writeFileSync(chatFile, json, 'utf-8')
      const oldLines = raw.split('\n').length
      const newLines = json.split('\n').length
      console.log(`  ${folder}: converted — ${oldLines} -> ${newLines} lines (${newMessages.length} msgs)`)
    }
    converted++
  } catch (err) {
    console.error(`  ${folder}: ERROR — ${err instanceof Error ? err.message : String(err)}`)
    errors++
  }
}

console.log()
console.log(`Done. ${converted} converted, ${skipped} already flat, ${errors} errors${dryRun ? ' (dry run)' : ''}.`)
