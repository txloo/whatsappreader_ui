import { promises as fsp } from 'node:fs'
import path from 'node:path'
import { log } from './logger.js'

export interface StarredChat {
  jid: string
  name: string
  ts: number
}

export class StarredStore {
  private file: string
  private starred = new Map<string, StarredChat>()

  constructor(file: string) {
    this.file = file
  }

  async load(): Promise<void> {
    try {
      const raw = await fsp.readFile(this.file, 'utf-8')
      const data = JSON.parse(raw) as unknown
      const list = Array.isArray(data) ? (data as StarredChat[]) : []
      this.starred = new Map()
      for (const s of list) {
        if (s && s.jid) {
          this.starred.set(s.jid, { jid: s.jid, name: s.name ?? '', ts: s.ts ?? Date.now() })
        }
      }
    } catch {
      /* no file yet */
    }
  }

  list(): StarredChat[] {
    return [...this.starred.values()]
  }

  isStarred(jid: string): boolean {
    return this.starred.has(jid)
  }

  async set(jid: string, starred: boolean, name?: string): Promise<boolean> {
    if (starred) {
      const existing = this.starred.get(jid)
      this.starred.set(jid, { jid, name: name ?? existing?.name ?? '', ts: existing?.ts ?? Date.now() })
    } else {
      this.starred.delete(jid)
    }
    await this.save()
    return starred
  }

  private async save(): Promise<void> {
    await fsp.mkdir(path.dirname(this.file), { recursive: true })
    await fsp.writeFile(this.file, JSON.stringify([...this.starred.values()], null, 2), 'utf-8')
    log.info('starred', `saved ${this.starred.size} starred chat${this.starred.size === 1 ? '' : 's'} to ${this.file}`)
  }
}
