#!/usr/bin/env node
/**
 * Backfill projects.searchKeywords without replacing documents or changing
 * unrelated fields. Requires Application Default Credentials.
 *
 * Usage:
 *   node scripts/migrateProjectSearchKeywords.mjs --project=<firebase-project-id> --dry-run
 *   node scripts/migrateProjectSearchKeywords.mjs --project=<firebase-project-id>
 */
import { createRequire } from 'node:module'
import { generateProjectSearchKeywords } from '../src/lib/projectSearchKeywords.mjs'

const requireFromFunctions = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp, applicationDefault, deleteApp } = requireFromFunctions('firebase-admin/app')
const { getFirestore, FieldPath } = requireFromFunctions('firebase-admin/firestore')

function parseArgs(argv) {
  const args = { dryRun: false }
  for (const item of argv.slice(2)) {
    const [key, ...rest] = item.replace(/^--/, '').split('=')
    if (key === 'dry-run') args.dryRun = true
    else if (key === 'project') args.project = rest.join('=')
    else throw new Error(`Unknown argument: ${item}`)
  }
  return args
}

async function main() {
  const args = parseArgs(process.argv)
  const projectId = args.project
  if (!projectId) throw new Error('Pass --project=<firebase-project-id>; the target must be explicit.')
  if (!args.dryRun && process.env.CONFIRM_PROJECT_SEARCH_KEYWORD_MIGRATION !== projectId) {
    throw new Error(`Write mode requires CONFIRM_PROJECT_SEARCH_KEYWORD_MIGRATION=${projectId}.`)
  }

  console.log(`Firebase project: ${projectId}${args.dryRun ? ' (DRY RUN; read only)' : ''}`)
  const app = initializeApp({ credential: applicationDefault(), projectId }, `project-search-${Date.now()}`)
  const db = getFirestore(app)
  // Keep each commit comfortably below Firestore's 10 MiB request limit.
  const pageSize = 40
  let cursor = null
  let scanned = 0
  let changed = 0
  let failed = 0
  try {
    while (true) {
      let q = db.collection('projects').orderBy(FieldPath.documentId()).limit(pageSize)
      if (cursor) q = q.startAfter(cursor)
      const page = await q.get()
      if (page.empty) break
      const batch = db.batch()
      let batchChanges = 0
      for (const snapshot of page.docs) {
        scanned += 1
        try {
          const data = snapshot.data()
          if (typeof data.title !== 'string' || !data.title.trim()) {
            throw new Error('Project title is missing or empty.')
          }
          const keywords = generateProjectSearchKeywords(data.title)
          const previous = Array.isArray(data.searchKeywords) ? data.searchKeywords : []
          if (previous.length !== keywords.length || previous.some((word, i) => word !== keywords[i])) {
            changed += 1
            if (!args.dryRun) {
              batch.update(snapshot.ref, { searchKeywords: keywords })
              batchChanges += 1
            }
          }
        } catch (error) {
          failed += 1
          console.error(`Failed ${snapshot.ref.path}: ${error instanceof Error ? error.message : error}`)
        }
      }
      if (batchChanges) await batch.commit()
      cursor = page.docs.at(-1)
      console.log(`Scanned ${scanned}; ${args.dryRun ? 'would update' : 'updated'} ${changed}; failed ${failed}.`)
      if (page.size < pageSize) break
    }
    console.log(`Finished. Scanned ${scanned}; ${args.dryRun ? 'would update' : 'updated'} ${changed}; failed ${failed}.`)
    if (failed) process.exitCode = 1
  } finally {
    await deleteApp(app)
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error)
  process.exitCode = 1
})
