import { getContentType, type WAMessage } from '@whiskeysockets/baileys'
import { toNumber } from './util.js'

export interface NormalizedMessage {
  id: string
  remoteJid: string
  participant?: string | null
  fromMe: boolean
  ts: number
  type: string
  text: string
  mediaFile?: string
}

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

/** Unwrap container messages (ephemeral / view-once) to reach the real content. */
function unwrap(content: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  let current = content ?? null
  for (let i = 0; i < 3 && current; i++) {
    const inner = (current.ephemeralMessage ?? current.viewOnceMessage ?? current.documentWithCaptionMessage) as
      | { message?: Record<string, unknown> }
      | undefined
    if (!inner?.message) break
    current = inner.message
  }
  return current
}

function textOf(content: Record<string, unknown>, type: string): string {
  const part = content[type] as Record<string, unknown> | undefined
  if (!part) return ''
  switch (type) {
    case 'conversation':
      return String(part ?? '')
    case 'extendedTextMessage':
      return String(part.text ?? part.canonicalUrl ?? '')
    case 'imageMessage':
    case 'videoMessage':
      return String(part.caption ?? '')
    case 'audioMessage':
      return String(part.ptt ? '(voice message)' : '(audio)')
    case 'stickerMessage':
      return '(sticker)'
    case 'documentMessage':
      return `(document: ${part.fileName ?? 'unnamed'})`
    case 'locationMessage': {
      const deg = part.degreesLatitude ?? part.degreesLongitude
      return deg ? `(location ${part.degreesLatitude}, ${part.degreesLongitude})` : '(location)'
    }
    case 'contactMessage':
      return `(contact: ${part.displayName ?? 'unknown'})`
    case 'pollCreationMessage':
      return `(poll: ${part.name ?? 'untitled'})`
    case 'reactMessage':
      return `(reaction: ${part.text ?? ''})`
    case 'groupInviteMessage':
      return `(group invite: ${part.groupName ?? 'unknown'})`
    case 'protocolMessage':
      return '(system message)'
    default:
      return `(${type})`
  }
}

export function normalizeMessage(msg: WAMessage): NormalizedMessage | null {
  const key = msg.key
  if (!key?.id || !key.remoteJid) return null
  const content = unwrap(msg.message as Record<string, unknown> | null)
  const rawType = content ? getContentType(content as never) ?? '' : ''
  const type = typeLabel(rawType)
  const text = content && rawType ? textOf(content, rawType) : ''
  return {
    id: key.id,
    remoteJid: key.remoteJid,
    participant: key.participant,
    fromMe: !!key.fromMe,
    ts: toNumber(msg.messageTimestamp),
    type,
    text,
  }
}

export function typeLabel(type: string): string {
  return TYPE_LABELS[type] ?? type
}
