import { readFileSync } from 'node:fs'
import path from 'node:path'
import { initializeApp, cert, getApps, type ServiceAccount } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

const args = process.argv.slice(2)
const dryRun = args.includes('--dry-run')

const credPath = path.resolve(process.cwd(), 'reportbuilder-180eb-6dcc514dad48.json')
const account = JSON.parse(readFileSync(credPath, 'utf-8')) as ServiceAccount & { project_id?: string }
const app = getApps()[0] ?? initializeApp({ credential: cert(account) })
const db = getFirestore(app)

console.log(`Firebase project: ${account.project_id ?? 'unknown'}`)
console.log(`Mode:             ${dryRun ? 'DRY RUN (no changes)' : 'LIVE DELETION'}`)
console.log()

async function cleanEmptyDocs(): Promise<number> {
  const snap = await db.collection('update_info').where('type', '==', 'text').get()
  console.log(`Firestore: found ${snap.size} text-type documents in update_info`)

  const toDelete = snap.docs.filter((doc) => {
    const data = doc.data()
    const noText = !data.text || (typeof data.text === 'string' && data.text.trim() === '')
    const noMedia = !data.storagePath
    return noText && noMedia
  })

  console.log(`Firestore: ${toDelete.length} have empty text and no media`)

  if (toDelete.length === 0) {
    return 0
  }

  let deleted = 0
  let batch = db.batch()
  let batchSize = 0

  for (const doc of toDelete) {
    if (dryRun) {
      deleted++
    } else {
      batch.delete(doc.ref)
      batchSize++
      deleted++
      if (batchSize === 500) {
        await batch.commit()
        console.log(`  deleted ${deleted}/${toDelete.length}...`)
        batch = db.batch()
        batchSize = 0
      }
    }
  }

  if (!dryRun && batchSize > 0) {
    await batch.commit()
  }

  console.log(`Firestore: ${dryRun ? 'would delete' : 'deleted'} ${deleted} documents`)
  return deleted
}

async function main() {
  try {
    const deleted = await cleanEmptyDocs()
    console.log()
    console.log(`Done. ${deleted} documents ${dryRun ? 'would be deleted' : 'deleted'}.`)
  } catch (err) {
    console.error('Fatal error:', err instanceof Error ? err.message : String(err))
    process.exit(1)
  }
}

void main()
