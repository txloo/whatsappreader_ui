import { Writable } from 'node:stream'
import pino, { type Logger } from 'pino'
import type { Server as IOServer } from 'socket.io'

export type LogLevel = 'trace' | 'debug' | 'info' | 'warn' | 'error'

export interface LogEntry {
  time: string
  level: LogLevel | 'fatal'
  tag: string
  msg: string
  data?: string
}

const MAX_BUFFER = 500
const buffer: LogEntry[] = []

let io: IOServer | null = null

const LEVEL_ORDER: Record<string, number> = {
  trace: 0,
  debug: 1,
  info: 2,
  warn: 3,
  error: 4,
  fatal: 5,
}

let minLevel = 0

export function setIO(server: IOServer | null): void {
  io = server
}

export function setMinLevel(level: string): void {
  minLevel = LEVEL_ORDER[level] ?? 2
}

export function getLogBuffer(): LogEntry[] {
  return [...buffer]
}

export function clearLogBuffer(): void {
  buffer.length = 0
}

const CONSOLE_COLORS: Record<string, string> = {
  trace: '\x1b[90m',
  debug: '\x1b[36m',
  info: '\x1b[32m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
  fatal: '\x1b[35m',
}

function record(level: LogLevel | 'fatal', tag: string, msg: string, data?: unknown): void {
  if (LEVEL_ORDER[level] < minLevel) return

  const entry: LogEntry = {
    time: new Date().toISOString(),
    level,
    tag,
    msg,
    data: data === undefined ? undefined : safeStringify(data),
  }

  buffer.push(entry)
  if (buffer.length > MAX_BUFFER) buffer.shift()

  const color = CONSOLE_COLORS[level] ?? ''
  const reset = '\x1b[0m'
  const extra = entry.data ? ` ${entry.data}` : ''
  console.log(`${color}${entry.time.slice(11, 19)} [${level.toUpperCase()}] [${tag}] ${entry.msg}${extra}${reset}`)

  io?.emit('log', entry)
}

function safeStringify(data: unknown): string {
  try {
    const seen = new WeakSet()
    return JSON.stringify(data, (_key, value) => {
      if (typeof value === 'bigint') return value.toString() + 'n'
      if (value instanceof Buffer) return `Buffer(${value.length})`
      if (typeof value === 'object' && value !== null) {
        if (seen.has(value)) return '[Circular]'
        seen.add(value)
      }
      return value
    })
  } catch {
    return String(data)
  }
}

export const log = {
  debug: (tag: string, msg: string, data?: unknown) => record('debug', tag, msg, data),
  info: (tag: string, msg: string, data?: unknown) => record('info', tag, msg, data),
  warn: (tag: string, msg: string, data?: unknown) => record('warn', tag, msg, data),
  error: (tag: string, msg: string, data?: unknown) => record('error', tag, msg, data),
}

/** Bridge that forwards Baileys' internal pino logs into our log system. */
function createPinoDestination(): Writable {
  let pending = ''
  return new Writable({
    write(chunk: Buffer | string, _encoding, callback) {
      pending += chunk.toString()
      let newline: number
      while ((newline = pending.indexOf('\n')) !== -1) {
        const line = pending.slice(0, newline)
        pending = pending.slice(newline + 1)
        if (!line.trim()) continue
        try {
          const rec = JSON.parse(line)
          const level = pinoLevelToLogLevel(rec.level)
          const tag = rec.msg?.includes('history') ? 'history' : 'baileys'
          const msg = typeof rec.msg === 'string' ? rec.msg : String(rec.msg ?? '')
          const { time: _t, level: _l, pid: _p, hostname: _h, msg: _m, ...rest } = rec
          const data = Object.keys(rest).length > 0 ? rest : undefined
          record(level, tag, msg, data)
        } catch {
          /* non-JSON line from pino — ignore */
        }
      }
      callback()
    },
  })
}

function pinoLevelToLogLevel(level: number): LogLevel | 'fatal' {
  if (level <= 10) return 'trace'
  if (level <= 20) return 'debug'
  if (level <= 30) return 'info'
  if (level <= 40) return 'warn'
  if (level <= 50) return 'error'
  return 'fatal'
}

export const pinoLogger: Logger = pino(
  { level: process.env.BAILEYS_LOG_LEVEL ?? 'info' },
  createPinoDestination()
)
