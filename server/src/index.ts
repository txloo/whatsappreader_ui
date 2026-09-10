import path from 'node:path'
import { existsSync, mkdirSync } from 'node:fs'
import express from 'express'
import { createServer } from 'node:http'
import { Server } from 'socket.io'
import { MemoryStore } from './memoryStore.js'
import { StarredStore } from './starred.js'
import { createBaileys } from './baileys.js'
import { createRouter } from './routes.js'
import { log, setIO, setMinLevel } from './logger.js'

try {
  process.loadEnvFile(path.resolve(process.cwd(), '.env'))
} catch {
  /* .env is optional */
}

const PORT = Number(process.env.PORT ?? 3001)
const DATA_DIR = path.resolve(process.cwd(), 'data')
const WEB_DIST = path.resolve(process.cwd(), 'web', 'dist')

setMinLevel(process.env.LOG_LEVEL ?? 'debug')

process.on('uncaughtException', (err) => {
  log.error('system', `uncaught exception: ${err?.stack ?? err}`)
})

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? (reason.stack ?? reason.message) : String(reason)
  log.error('system', `unhandled rejection: ${msg}`)
})

mkdirSync(DATA_DIR, { recursive: true })
const EXPORTS_DIR = path.join(DATA_DIR, 'exports')
mkdirSync(EXPORTS_DIR, { recursive: true })
const store = new MemoryStore()
const starred = new StarredStore(path.join(DATA_DIR, 'starred.json'))
void starred.load()
void store.loadExports(EXPORTS_DIR)
const app = express()
app.use(express.json())

const httpServer = createServer(app)
const io = new Server(httpServer, {
  cors: { origin: true, credentials: true },
})
setIO(io)

  const baileys = createBaileys(store, io, DATA_DIR, starred, EXPORTS_DIR)

app.use('/api', createRouter({ store, baileys, io, exportsDir: EXPORTS_DIR, starred }))

const serveFrontend = existsSync(path.join(WEB_DIST, 'index.html'))
if (serveFrontend) {
  app.use(express.static(WEB_DIST))
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(WEB_DIST, 'index.html'))
  })
  log.info('system', `serving built frontend from ${WEB_DIST}`)
} else {
  log.info('system', 'web/dist not found — frontend served by Vite dev server (run "npm run dev")')
}

httpServer.listen(PORT, () => {
  log.info('system', `server listening on http://localhost:${PORT}`)
})

void baileys.start()

async function shutdown(signal: string): Promise<void> {
  log.info('system', `received ${signal} — shutting down`)
  await baileys.stop()
  httpServer.close(() => process.exit(0))
}

process.on('SIGINT', () => void shutdown('SIGINT'))
process.on('SIGTERM', () => void shutdown('SIGTERM'))
