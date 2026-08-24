import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')

interface Message {
  id: string
  ts: number
  fromMe: boolean
  sender: string
  senderName: string | null
  type: string
  text: string
  mediaType?: string | null
  mediaMime?: string | undefined
  mediaFile?: string | undefined
  mediaStatus?: 'downloaded' | 'skipped' | 'expired' | null
  media?: { type: string; mime?: string; fileName?: string; size?: number; file?: string; status: string } | null
  raw?: { message?: { conversation?: string } }
}

interface ChatData {
  exportedAt: string
  chat: { id: string; name: string; isGroup: boolean }
  contacts: Record<string, string | null>
  messageCount: number
  mediaCount: { total: number; downloaded: number; failed: number }
  messages: Message[]
  range?: { from?: string; to?: string }
}

function writeChatJson(data: ChatData): string {
  const { messages, ...meta } = data
  const metaStr = JSON.stringify(meta, null, 2)
  const msgLines = messages.map((m) => '    ' + JSON.stringify(m))
  return metaStr.slice(0, -1) + ',\n  "messages": [\n' + msgLines.join(',\n') + '\n  ]\n}'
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

let totalFixed = 0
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

    let fixed = 0
    for (const msg of data.messages) {
      if (msg.type === 'conversation' && (!msg.text || msg.text.trim() === '')) {
        const rawText = msg.raw?.message?.conversation
        if (rawText) {
          msg.text = rawText
          fixed++
        }
      }
    }

    if (fixed === 0) {
      console.log(`  ${folder}: no empty-text messages found`)
      continue
    }

    if (dryRun) {
      console.log(`  ${folder}: would fix ${fixed} messages`)
    } else {
      const json = writeChatJson(data)
      writeFileSync(chatFile, json, 'utf-8')
      console.log(`  ${folder}: fixed ${fixed} messages`)
    }
    totalFixed += fixed
  } catch (err) {
    console.error(`  ${folder}: ERROR — ${err instanceof Error ? err.message : String(err)}`)
    errors++
  }
}

console.log()
console.log(`Done. ${totalFixed} messages fixed across ${folders.length} chats${dryRun ? ' (dry run)' : ''}.`)
