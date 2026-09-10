import { promises as fsp } from 'node:fs'
import path from 'node:path'
import type { Chat, Contact, GroupMetadata, WAMessage } from '@whiskeysockets/baileys'
import { log } from './logger.js'
import { toNumber } from './util.js'
import { normalizeMessage } from './normalize.js'

export interface ChatSummary {
  id: string
  name: string
  isGroup: boolean
  lastMessageTs: number
  unread: number
  preview: string
  type: string
  starred?: boolean
}

function stripDevice(jid: string): string {
  return jid.replace(/:\d+@/g, '@')
}

export class MemoryStore {
  private chats = new Map<string, Chat>()
  private messages = new Map<string, Map<string, WAMessage>>()
  private contacts = new Map<string, Contact>()
  private groups = new Map<string, GroupMetadata>()
  private lidToPn = new Map<string, string>()
  private pnToLid = new Map<string, string>()
  private mediaFiles = new Map<string, string>()

  /** Resolve a JID to its canonical form: device suffix stripped, `@lid` → `@s.whatsapp.net` when mapped. */
  canonicalJid(jid: string | null | undefined): string {
    if (!jid) return ''
    let j = stripDevice(jid)
    if (j.endsWith('@lid')) {
      const pn = this.lidToPn.get(j)
      if (pn) j = pn
    }
    return j
  }

  private learnMapping(lid?: string | null, pn?: string | null): void {
    if (!lid || !pn) return
    lid = stripDevice(lid)
    pn = stripDevice(pn)
    if (!lid.endsWith('@lid') || !pn.endsWith('@s.whatsapp.net')) return
    if (this.lidToPn.get(lid) === pn) return
    this.lidToPn.set(lid, pn)
    this.pnToLid.set(pn, lid)

    const rekey = (from: string, to: string): void => {
      if (this.chats.has(from)) {
        const chat = this.chats.get(from)!
        this.chats.delete(from)
        chat.id = to
        this.chats.set(to, chat)
      }
      const msgs = this.messages.get(from)
      if (msgs) {
        this.messages.delete(from)
        this.messages.set(to, msgs)
      }
      if (this.contacts.has(from)) {
        const contact = this.contacts.get(from)!
        this.contacts.delete(from)
        contact.id = to
        this.contacts.set(to, contact)
      }
    }
    rekey(lid, pn)
  }

  private learnFromChat(chat: Chat): void {
    const c = chat as Chat & { pnJid?: string; lidJid?: string }
    if (!chat.id) return
    if (chat.id.endsWith('@lid') && c.pnJid) this.learnMapping(chat.id, c.pnJid)
    else if (chat.id.endsWith('@s.whatsapp.net') && c.lidJid) this.learnMapping(c.lidJid, chat.id)
  }

  private learnFromContact(contact: Contact): void {
    const c = contact as Contact & { lid?: string; phoneNumber?: string }
    if (c.lid && c.phoneNumber) this.learnMapping(c.lid, c.phoneNumber)
  }

  private learnFromMessage(msg: WAMessage): void {
    const key = msg.key
    if (!key?.remoteJid) return
    const alt = (key as { remoteJidAlt?: string }).remoteJidAlt
    if (!alt) return
    if (key.remoteJid.endsWith('@lid') && alt.endsWith('@s.whatsapp.net')) this.learnMapping(key.remoteJid, alt)
    else if (key.remoteJid.endsWith('@s.whatsapp.net') && alt.endsWith('@lid')) this.learnMapping(alt, key.remoteJid)
  }

  // ── Messages ──────────────────────────────────────────────────────────────

  upsertMessage(msg: WAMessage): void {
    this.learnFromMessage(msg)
    const jid = this.canonicalJid(msg.key?.remoteJid)
    const id = msg.key?.id
    if (!jid || !id) return
    let map = this.messages.get(jid)
    if (!map) {
      map = new Map()
      this.messages.set(jid, map)
    }
    map.set(id, msg)
  }

  upsertMessages(messages: WAMessage[]): number {
    let count = 0
    for (const msg of messages) {
      this.learnFromMessage(msg)
      const jid = this.canonicalJid(msg.key?.remoteJid)
      const id = msg.key?.id
      if (!jid || !id) continue
      let map = this.messages.get(jid)
      if (!map) {
        map = new Map()
        this.messages.set(jid, map)
      }
      map.set(id, msg)
      count++
    }
    return count
  }

  deleteMessages(keys: { remoteJid?: string; id?: string }[]): number {
    let count = 0
    for (const key of keys) {
      if (key.remoteJid && key.id) {
        const jid = this.canonicalJid(key.remoteJid)
        if (this.messages.get(jid)?.delete(key.id)) count++
      }
    }
    return count
  }

  private sortedByTsDesc(jid: string): WAMessage[] {
    const map = this.messages.get(jid)
    if (!map) return []
    return [...map.values()].sort((a, b) => toNumber(b.messageTimestamp) - toNumber(a.messageTimestamp))
  }

  getMessages(jid: string, limit: number, beforeTs?: number): WAMessage[] {
    const cj = this.canonicalJid(jid)
    const all = this.sortedByTsDesc(cj)
    const list = beforeTs !== undefined ? all.filter((m) => toNumber(m.messageTimestamp) < beforeTs) : all
    return list.slice(0, limit)
  }

  getLatestMessages(jid: string, limit = 1): WAMessage[] {
    const cj = this.canonicalJid(jid)
    return this.sortedByTsDesc(cj).slice(0, limit)
  }

  getOldestMessage(jid: string): WAMessage | undefined {
    const cj = this.canonicalJid(jid)
    const map = this.messages.get(cj)
    if (!map) return undefined
    let oldest: WAMessage | undefined
    for (const m of map.values()) {
      if (!oldest || toNumber(m.messageTimestamp) < toNumber(oldest.messageTimestamp)) oldest = m
    }
    return oldest
  }

  getAllMessages(jid: string): WAMessage[] {
    const cj = this.canonicalJid(jid)
    const map = this.messages.get(cj)
    if (!map) return []
    return [...map.values()].sort(
      (a, b) =>
        toNumber(a.messageTimestamp) - toNumber(b.messageTimestamp) ||
        ((a.key.id ?? '') < (b.key.id ?? '') ? -1 : 1)
    )
  }

  getMessage(jid: string, id: string): WAMessage | undefined {
    const cj = this.canonicalJid(jid)
    return this.messages.get(cj)?.get(id)
  }

  countMessages(jid: string): number {
    const cj = this.canonicalJid(jid)
    return this.messages.get(cj)?.size ?? 0
  }

  getMediaFile(jid: string, msgId: string): string | undefined {
    return this.mediaFiles.get(msgId)
  }

  setMediaFile(msgId: string, relativePath: string): void {
    this.mediaFiles.set(msgId, relativePath)
  }

  // ── Chats ────────────────────────────────────────────────────────────────

  upsertChat(chat: Chat): void {
    this.learnFromChat(chat)
    const cj = this.canonicalJid(chat.id)
    if (!cj) return
    const existing = this.chats.get(cj)
    const merged: Chat = existing ? { ...existing, ...chat, id: cj } : { ...chat, id: cj }
    this.chats.set(cj, merged)
  }

  upsertChats(chats: Chat[]): number {
    let count = 0
    for (const chat of chats) {
      this.upsertChat(chat)
      count++
    }
    return count
  }

  mergeChatUpdate(id: string, update: Partial<Chat>): void {
    if (!id) return
    const cj = this.canonicalJid(id)
    const existing = this.chats.get(cj)
    const merged: Chat = existing ? { ...existing, ...update, id: cj } : ({ id: cj, ...update } as Chat)
    this.chats.set(cj, merged)
  }

  deleteChat(jid: string): void {
    const cj = this.canonicalJid(jid)
    this.chats.delete(cj)
    this.messages.delete(cj)
  }

  getChat(jid: string): Chat | undefined {
    const cj = this.canonicalJid(jid)
    return this.chats.get(cj)
  }

  listChats(): ChatSummary[] {
    const summaries: ChatSummary[] = []
    for (const chat of this.chats.values()) {
      if (!chat.id) continue
      const isGroup = chat.id.endsWith('@g.us')
      const contactName = this.contactName(chat.id)
      const groupSubject = isGroup ? this.groupSubject(chat.id) : undefined
      const name = chat.name || contactName || groupSubject || chat.id
      const lastTs = toNumber(chat.conversationTimestamp)
      const unread = toNumber(chat.unreadCount)
      let preview = ''
      let type = ''
      const last = this.getLatestMessages(chat.id, 1)[0]
      if (last) {
        const norm = normalizeMessage(last)
        preview = norm?.text ?? ''
        type = norm?.type ?? ''
      }
      summaries.push({ id: chat.id, name, isGroup, lastMessageTs: lastTs, unread, preview, type })
    }
    summaries.sort((a, b) => b.lastMessageTs - a.lastMessageTs)
    return summaries
  }

  // ── Contacts ──────────────────────────────────────────────────────────────

  upsertContact(contact: Contact): void {
    this.learnFromContact(contact)
    const cj = this.canonicalJid(contact.id)
    if (!cj) return
    this.contacts.set(cj, { ...contact, id: cj })
  }

  upsertContacts(contacts: Contact[]): number {
    let count = 0
    for (const contact of contacts) {
      this.upsertContact(contact)
      count++
    }
    return count
  }

  mergeContactUpdate(id: string, update: Partial<Contact>): void {
    if (!id) return
    const cj = this.canonicalJid(id)
    const existing = this.contacts.get(cj)
    const merged: Contact = existing ? { ...existing, ...update, id: cj } : ({ id: cj, ...update } as Contact)
    this.contacts.set(cj, merged)
  }

  contactName(jid: string): string | undefined {
    const cj = this.canonicalJid(jid)
    const contact = this.contacts.get(cj)
    return contact?.name || contact?.notify || undefined
  }

  // ── Groups ────────────────────────────────────────────────────────────────

  upsertGroup(group: GroupMetadata): void {
    const id = group.id
    if (!id) return
    this.groups.set(id, group)
  }

  groupSubject(jid: string): string | undefined {
    return this.groups.get(jid)?.subject || undefined
  }

  // ── Stats / seeding ───────────────────────────────────────────────────────

  stats(): { chats: number; messages: number; contacts: number } {
    let messages = 0
    for (const map of this.messages.values()) messages += map.size
    return { chats: this.chats.size, messages, contacts: this.contacts.size }
  }

  /** Seed the store from export folders so exported chats are readable offline. */
  async loadExports(exportsDir: string): Promise<number> {
    let folders: string[] = []
    try {
      folders = (await fsp.readdir(exportsDir, { withFileTypes: true }))
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
    } catch {
      return 0
    }
    let loaded = 0
    for (const folder of folders) {
      const jid = this.canonicalJid(folder)
      if (!jid) continue
      try {
        const raw = await fsp.readFile(path.join(exportsDir, folder, 'chat.json'), 'utf-8')
        const data = JSON.parse(raw) as {
          chat?: { id?: string; name?: string; isGroup?: boolean }
          contacts?: Record<string, string | null>
          messages?: { id?: string; ts?: number; raw?: WAMessage; mediaFile?: string }[]
        }
        const isGroup = jid.endsWith('@g.us')
        const lastTs = (data.messages ?? [])
          .map((m) => toNumber(m.ts))
          .filter((t) => t > 0)
          .sort((a, b) => b - a)[0] ?? 0
        this.chats.set(jid, {
          id: jid,
          name: data.chat?.name ?? jid,
          conversationTimestamp: lastTs,
        } as unknown as Chat)
        if (data.contacts) {
          for (const [cid, cname] of Object.entries(data.contacts)) {
            if (cname === null) continue
            const cc = this.canonicalJid(cid)
            this.contacts.set(cc, { id: cc, name: cname } as unknown as Contact)
          }
        }
        let map = this.messages.get(jid)
        if (!map) {
          map = new Map()
          this.messages.set(jid, map)
        }
        for (const m of data.messages ?? []) {
          if (m.raw && m.id) map.set(m.id, m.raw)
          if (m.id && m.mediaFile) this.mediaFiles.set(m.id, m.mediaFile)
        }
        loaded++
      } catch (error) {
        log.warn('store', `failed to load export folder ${folder}: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    if (loaded > 0) log.info('store', `seeded ${loaded} exported chats from ${exportsDir} (${this.mediaFiles.size} media files)`)
    return loaded
  }
}
