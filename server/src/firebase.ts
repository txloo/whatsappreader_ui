import { readFileSync } from 'node:fs'
import path from 'node:path'
import { initializeApp, cert, getApps, type App, type ServiceAccount } from 'firebase-admin/app'
import { getFirestore, type Firestore } from 'firebase-admin/firestore'
import { getStorage, type Storage } from 'firebase-admin/storage'
import { log } from './logger.js'

export interface FirebaseServices {
  db: Firestore
  bucket: ReturnType<Storage['bucket']>
}

let services: FirebaseServices | null | undefined

export function isFirebaseConfigured(): boolean {
  return !!process.env.FIREBASE_SERVICE_ACCOUNT_PATH
}

export function getFirebase(): FirebaseServices | null {
  if (services !== undefined) return services
  const credPath = process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  if (!credPath) {
    services = null
    return null
  }
  try {
    const account = JSON.parse(readFileSync(path.resolve(process.cwd(), credPath), 'utf-8')) as ServiceAccount
    const app: App = getApps()[0] ?? initializeApp({ credential: cert(account) })
    const db = getFirestore(app)
    const bucketName = `${account.projectId ?? 'reportbuilder-180eb'}.firebasestorage.app`
    const bucket = getStorage(app).bucket(bucketName)
    services = { db, bucket }
    log.info('firebase', `initialized firebase (bucket ${bucketName})`)
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error)
    log.error('firebase', `failed to initialize firebase: ${reason}`)
    services = null
  }
  return services ?? null
}
