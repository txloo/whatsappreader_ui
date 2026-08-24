import { readFileSync } from 'node:fs'
import path from 'node:path'
import { initializeApp, cert, getApps, type ServiceAccount } from 'firebase-admin/app'
import { FieldValue, getFirestore } from 'firebase-admin/firestore'
import { getStorage } from 'firebase-admin/storage'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')
const projectIdx = args.indexOf('--project')
const chatIdx = args.indexOf('--chat')
const filterProject = projectIdx !== -1 ? args[projectIdx + 1] : undefined
const filterChat = chatIdx !== -1 ? args[chatIdx + 1] : undefined

const credPath = path.resolve(process.cwd(), 'reportbuilder-180eb-6dcc514dad48.json')
const account = JSON.parse(readFileSync(credPath, 'utf-8')) as ServiceAccount & { project_id?: string }
const app = getApps()[0] ?? initializeApp({ credential: cert(account) })
const db = getFirestore(app)
const bucketName = `${account.project_id ?? 'reportbuilder-180eb'}.firebasestorage.app`
const bucket = getStorage(app).bucket(bucketName)

console.log(`Firebase project: ${account.project_id ?? 'unknown'}`)
console.log(`Storage bucket:   ${bucket.name}`)
console.log(`Mode:             ${dryRun ? 'DRY RUN (no changes)' : 'LIVE DELETION'}`)
if (filterProject) console.log(`Filter project:   ${filterProject}`)
if (filterChat) console.log(`Filter chat:      ${filterChat}`)
console.log()

// ── Firestore: delete update_info docs ───────────────────────────────────────

async function deleteFirestoreDocs(): Promise<number> {
  let query: FirebaseFirestore.Query = db.collection('update_info')
  if (filterProject) query = query.where('projectId', '==', filterProject)
  if (filterChat) query = query.where('chatId', '==', filterChat)

  let total = 0
  let batch = db.batch()
  let batchSize = 0

  const snap = await query.get()
  console.log(`Firestore: found ${snap.size} documents in update_info`)

  for (const doc of snap.docs) {
    if (dryRun) {
      total++
    } else {
      batch.delete(doc.ref)
      batchSize++
      total++
      if (batchSize === 500) {
        await batch.commit()
        console.log(`  deleted ${total}/${snap.size}...`)
        batch = db.batch()
        batchSize = 0
      }
    }
  }

  if (!dryRun && batchSize > 0) {
    await batch.commit()
  }

  console.log(`Firestore: ${dryRun ? 'would delete' : 'deleted'} ${total} documents`)
  return total
}

// ── Storage: delete all files under updates/ ─────────────────────────────────

async function deleteStorageFiles(): Promise<number> {
  const [files] = await bucket.getFiles({ prefix: 'updates/' })
  console.log(`Storage: found ${files.length} files under updates/`)

  let deleted = 0
  let errors = 0

  for (const file of files) {
    if (dryRun) {
      deleted++
    } else {
      try {
        await file.delete()
        deleted++
        if (deleted % 100 === 0) console.log(`  deleted ${deleted}/${files.length}...`)
      } catch (err) {
        errors++
        console.error(`  failed to delete ${file.name}: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
  }

  console.log(`Storage: ${dryRun ? 'would delete' : 'deleted'} ${deleted} files (${errors} errors)`)
  return deleted
}

// ── Projects: remove customTimelineUpdates field ────────────────────────────

async function cleanTimelineField(): Promise<number> {
  const snap = await db.collection('projects').get()
  console.log(`Timeline: found ${snap.size} project docs`)

  let cleaned = 0
  let batch = db.batch()
  let batchSize = 0

  for (const doc of snap.docs) {
    const data = doc.data()
    if (!('customTimelineUpdates' in data)) continue
    if (dryRun) {
      console.log(`  [dry-run] would remove customTimelineUpdates from ${doc.id}`)
      cleaned++
    } else {
      batch.update(doc.ref, { customTimelineUpdates: FieldValue.delete() })
      batchSize++
      cleaned++
      if (batchSize === 500) {
        await batch.commit()
        console.log(`  cleaned ${cleaned}/${snap.size}...`)
        batch = db.batch()
        batchSize = 0
      }
    }
  }

  if (!dryRun && batchSize > 0) {
    await batch.commit()
  }

  console.log(`Timeline: ${dryRun ? 'would clean' : 'cleaned'} ${cleaned} project docs`)
  return cleaned
}

// ── Main ────────────────────────────────────────────────────────────────────

async function main() {
  try {
    const docsDeleted = await deleteFirestoreDocs()
    const filesDeleted = await deleteStorageFiles()
    const timelineCleaned = await cleanTimelineField()
    console.log()
    console.log(`Done. ${docsDeleted} Firestore docs, ${filesDeleted} Storage files, ${timelineCleaned} timeline fields ${dryRun ? '(dry run)' : 'cleaned'}.`)
  } catch (err) {
    console.error('Fatal error:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}

void main()
